import { deriveStableId } from '../simulation/core/ids';
import { m4CommandSchema } from '../simulation/core/m4Commands';
import { M4_CONTENT_PACK } from '../simulation/core/m4Content';
import type { M4WorldState } from '../simulation/core/m4State';
import type { M4EngineClient } from '../workers/m4EngineClient';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

function selectField(labelText: string, testId: string): { readonly label: HTMLLabelElement; readonly select: HTMLSelectElement } {
  const label = node('label', `${labelText} `);
  const select = node('select');
  select.dataset.testid = testId;
  label.append(select);
  return { label, select };
}

function setStatus(root: HTMLElement, text: string, tone: 'idle' | 'good' | 'bad'): void {
  const status = root.querySelector<HTMLElement>('[data-testid="m4-status"]');
  if (!status) return;
  status.textContent = text;
  status.dataset.tone = tone;
}

function arenas(): readonly { readonly id: string; readonly provinceId: string }[] {
  return M4_CONTENT_PACK.definitions
    .filter((entry) => entry.kind === 'm4_arena')
    .map((entry) => {
      const data = entry.data as { arenaId: string; provinceId: string };
      return { id: data.arenaId, provinceId: data.provinceId };
    });
}

export function mountM4Playtest(
  root: HTMLElement,
  client: M4EngineClient,
  initialState: M4WorldState,
  onBack: () => void,
): () => void {
  let state = initialState;
  let busy = false;
  root.replaceChildren();

  const header = node('header');
  header.append(node('h1', 'Shinobi Chronicles M4'), node('p', 'Combat, health, monthly recovery, and archive playtest'));
  root.append(header);

  const toolbar = node('section');
  toolbar.className = 'card';
  toolbar.setAttribute('aria-label', 'M4 world controls');
  const advance = node('button', 'Advance one month');
  advance.dataset.testid = 'm4-advance';
  const exportButton = node('button', 'Export portable save');
  exportButton.dataset.testid = 'm4-export';
  const back = node('button', 'Return to M2');
  back.dataset.testid = 'm4-back';
  const status = node('p');
  status.dataset.testid = 'm4-status';
  status.dataset.tone = 'good';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  toolbar.append(advance, exportButton, back, status);
  root.append(toolbar);

  const summary = node('section');
  summary.className = 'card';
  summary.dataset.testid = 'm4-summary';
  root.append(summary);

  const combat = node('section');
  combat.className = 'card';
  combat.setAttribute('aria-labelledby', 'm4-combat-heading');
  combat.append(node('h2', 'Start a 1v1 encounter'));
  combat.lastElementChild!.id = 'm4-combat-heading';
  const [arenaField, actorField, opponentField, modeField] = [
    selectField('Arena', 'm4-arena'),
    selectField('Controlled fighter', 'm4-actor'),
    selectField('Opponent', 'm4-opponent'),
    selectField('Mode', 'm4-mode'),
  ];
  for (const arena of arenas()) {
    const option = node('option', `${arena.id} · ${arena.provinceId}`);
    option.value = arena.id;
    arenaField.select.append(option);
  }
  for (const mode of ['sparring', 'hostile'] as const) {
    const option = node('option', mode);
    option.value = mode;
    modeField.select.append(option);
  }
  const startCombat = node('button', 'Start encounter');
  startCombat.dataset.testid = 'm4-start-combat';
  const combatHint = node('p', 'Choose an opponent who shares the controlled fighter’s province. A strike uses the pinned basic technique.');
  combat.append(arenaField.label, actorField.label, opponentField.label, modeField.label, startCombat, combatHint);
  root.append(combat);

  const roster = node('section');
  roster.className = 'card';
  roster.append(node('h2', 'Roster and health'));
  roster.dataset.testid = 'm4-roster';
  root.append(roster);

  const events = node('section');
  events.className = 'card';
  events.append(node('h2', 'Recent events'));
  const eventList = node('ol');
  eventList.dataset.testid = 'm4-events';
  events.append(eventList);
  root.append(events);

  const selectedActorId = (): string => state.politics.controlledCharacterId ?? '';
  const refreshControls = (): void => {
    const actor = state.characters.find((character) => character.characterId === selectedActorId());
    actorField.select.replaceChildren();
    if (actor) {
      const option = node('option', `${actor.characterId} (${actor.status})`);
      option.value = actor.characterId;
      actorField.select.append(option);
    }
    const opponents = state.characters.filter((character) => character.status === 'living'
      && character.characterId !== selectedActorId() && character.locationId === actor?.locationId
      && character.activeActivityId === null);
    opponentField.select.replaceChildren();
    for (const opponent of opponents) {
      const option = node('option', opponent.characterId);
      option.value = opponent.characterId;
      opponentField.select.append(option);
    }
    opponentField.select.disabled = opponents.length === 0;
    startCombat.disabled = busy || !actor || actor.status !== 'living' || opponents.length === 0;
    arenaField.select.value = arenas().find((arena) => arena.provinceId === actor?.locationId)?.id ?? '';
    if (!arenaField.select.value) startCombat.disabled = true;
    combatHint.textContent = opponents.length === 0
      ? `No available living opponent is currently in ${actor?.locationId ?? 'the controlled fighter’s province'}. Advance a month or reopen a world with co-located characters.`
      : 'Choose an opponent who shares the controlled fighter’s province. A strike uses the pinned basic technique.';
  };

  const render = (): void => {
    summary.replaceChildren();
    summary.append(node('h2', 'World'), node('p', `World ${state.worldId} · month ${state.clock.monthIndex} · revision ${state.revision}`));
    roster.replaceChildren(node('h2', 'Roster and health'));
    const table = node('table');
    const head = node('tr');
    for (const column of ['Character', 'Status', 'Province', 'Vitality', 'Energy', 'Injuries', 'Captivity']) {
      head.append(node('th', column));
    }
    const thead = node('thead');
    thead.append(head);
    table.append(thead);
    const body = node('tbody');
    for (const character of state.characters) {
      const health = state.healthByCharacterId[character.characterId]!;
      const row = node('tr');
      for (const value of [
        character.characterId + (character.characterId === state.politics.controlledCharacterId ? ' · controlled' : ''),
        character.status,
        character.locationId,
        String(health.vitality),
        String(health.energy),
        health.injuries.map((injury) => `${injury.area} L${injury.level} (${injury.remainingRecoveryMonths}m)`).join(', ') || 'none',
        health.captivity?.captorCharacterId ?? 'none',
      ]) row.append(node('td', value));
      body.append(row);
    }
    table.append(body);
    roster.append(table);
    eventList.replaceChildren();
    for (const event of [...state.events].slice(-12).reverse()) {
      eventList.append(node('li', `M${event.monthIndex} · ${event.type}`));
    }
    refreshControls();
  };

  const run = async (action: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    advance.disabled = true;
    exportButton.disabled = true;
    setStatus(root, 'Saving M4 transaction…', 'idle');
    refreshControls();
    try {
      await action();
      render();
    } catch (error) {
      setStatus(root, error instanceof Error ? error.message : String(error), 'bad');
    } finally {
      busy = false;
      advance.disabled = false;
      exportButton.disabled = false;
      refreshControls();
    }
  };

  advance.addEventListener('click', () => void run(async () => {
    const outcome = await client.advance('important-events');
    state = outcome.state;
    setStatus(root, outcome.result.status === 'rejected'
      ? `Month rejected: ${outcome.result.code}`
      : outcome.result.status === 'interrupted'
        ? `Month ${outcome.result.monthIndex} committed; paused for ${outcome.result.pauseReason}`
        : `Month ${outcome.result.monthIndex} committed.`, outcome.result.status === 'rejected' ? 'bad' : 'good');
  }));

  startCombat.addEventListener('click', () => void run(async () => {
    const actorId = actorField.select.value;
    const opponentId = opponentField.select.value;
    const commandId = deriveStableId('cmd', `m4-playtest|${state.worldId}|${state.revision}|${Date.now()}`);
    const command = m4CommandSchema.parse({
      commandId,
      actorId,
      expectedRevision: state.revision,
      kind: 'start_combat',
      payload: {
        arenaId: arenaField.select.value,
        mode: modeField.select.value as 'sparring' | 'hostile',
        objective: { kind: 'defeat' },
        allyIds: [actorId],
        opponentIds: [opponentId],
        ordersByCharacterId: {
          [actorId]: [
            { condition: { kind: 'always' }, actionId: 'strike', techniqueId: 'shinobi-m4:technique-basic-strike' },
            { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
          ],
        },
        interruptionPolicy: 'important-events',
      },
    });
    const result = await client.execute(command);
    const query = await client.query({ kind: 'snapshot' });
    if (query.kind === 'snapshot') state = query.value.state;
    setStatus(root, result.status === 'applied' || result.status === 'interrupted'
      ? `${result.status}: ${result.events.length} combat and cascade events committed.`
      : result.status === 'rejected' ? `Combat rejected: ${result.code} · ${result.message}` : 'Duplicate command replayed.',
    result.status === 'rejected' ? 'bad' : 'good');
  }));

  exportButton.addEventListener('click', () => void run(async () => {
    const text = await client.exportPortable(state.worldId);
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = node('a', 'Download M4 portable save');
    link.href = url;
    link.download = `${state.worldId}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setStatus(root, 'Validated M4 save exported.', 'good');
  }));

  back.addEventListener('click', onBack);
  render();
  return () => root.replaceChildren();
}
