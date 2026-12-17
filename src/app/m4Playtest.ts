import { deriveStableId, compareStableIds } from '../simulation/core/ids';
import {
  M4_COMBAT_ACTION_IDS,
  M4_MAX_TEAM_SIZE,
  m4CommandSchema,
  type M4CombatOrderCondition,
  type M4PublicCommand,
} from '../simulation/core/m4Commands';
import { M4_CONTENT_PACK } from '../simulation/core/m4Content';
import { derivePoliticsAuthority } from '../simulation/politics/authority';
import type { M4WorldState } from '../simulation/core/m4State';
import type { M4EngineClient } from '../workers/m4EngineClient';
import {
  localizeCharacterLabel,
  localizeEventType,
  localizeInjury,
  localizeProvinceId,
  localizeRejection,
  localizeUiDom,
  localizeUiText,
} from './localization';

export interface M4CombatCommandInput {
  readonly state: M4WorldState;
  readonly commandId: string;
  readonly allyIds: readonly string[];
  readonly opponentIds: readonly string[];
  readonly mode: 'sparring' | 'hostile';
  readonly objective: { readonly kind: 'defeat' }
    | { readonly kind: 'escape' | 'capture' | 'protect'; readonly characterId: string };
  readonly rule: {
    readonly condition: M4CombatOrderCondition;
    readonly actionId: (typeof M4_COMBAT_ACTION_IDS)[number];
  };
}

export function buildM4CombatCommand(input: M4CombatCommandInput): M4PublicCommand {
  const actorId = input.state.politics.controlledCharacterId;
  if (actorId === null) throw new Error('M4 combat requires a controlled character');
  const actor = input.state.characters.find((character) => character.characterId === actorId);
  const arenaId = arenas().find((arena) => arena.provinceId === actor?.locationId)?.id;
  if (!arenaId) throw new Error(`No M4 arena is defined for ${actor?.locationId ?? 'the controlled character'}`);
  const allyIds = [...new Set([...input.allyIds, actorId])].sort(compareStableIds);
  const opponentIds = [...new Set(input.opponentIds)].sort(compareStableIds);
  const techniqueId = input.rule.actionId === 'strike' ? 'shinobi-m4:technique-basic-strike' : null;
  return m4CommandSchema.parse({
    commandId: input.commandId,
    actorId,
    expectedRevision: input.state.revision,
    kind: 'start_combat',
    payload: {
      arenaId,
      mode: input.mode,
      objective: input.objective,
      allyIds,
      opponentIds,
      ordersByCharacterId: {
        [actorId]: [
          { condition: input.rule.condition, actionId: input.rule.actionId, techniqueId },
          { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
        ],
      },
      interruptionPolicy: 'important-events',
    },
  });
}

export function buildM4CaptivityCommand(input: {
  readonly state: M4WorldState;
  readonly commandId: string;
  readonly kind: 'attempt_escape' | 'release_captive';
  readonly captiveCharacterId: string;
}): M4PublicCommand {
  const actorId = input.state.politics.controlledCharacterId;
  if (actorId === null) throw new Error('M4 captivity actions require a controlled character');
  return m4CommandSchema.parse({
    commandId: input.commandId,
    actorId,
    expectedRevision: input.state.revision,
    kind: input.kind,
    payload: { captiveCharacterId: input.captiveCharacterId },
  });
}

export function canReleaseM4Captive(state: M4WorldState, captiveCharacterId: string): boolean {
  const actorId = state.politics.controlledCharacterId;
  const actor = state.characters.find((character) => character.characterId === actorId);
  const captive = state.characters.find((character) => character.characterId === captiveCharacterId);
  const captivity = state.healthByCharacterId[captiveCharacterId]?.captivity;
  if (!actorId || actor?.status !== 'living' || !captive || !captivity || actor.locationId !== captive.locationId) return false;
  if (captivity.captorCharacterId === actorId) return true;
  const hasOfficeAuthority = state.politics.offices.some((office) => office.holderId === actorId
    && M4_CONTENT_PACK.definitions.some((entry) => entry.kind === 'm4_office_authority'
      && (entry.data as { officeId: string }).officeId === office.officeId
      && (entry.data as { combatProvinceId: string }).combatProvinceId === captive.locationId));
  const authority = derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters,
    characterId: actorId,
    monthIndex: state.clock.monthIndex,
  });
  return hasOfficeAuthority
    || authority.permissions.includes(`combat.command:${captive.locationId}`);
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = localizeUiText(text);
  return element;
}

function selectField(labelText: string, testId: string): { readonly label: HTMLLabelElement; readonly select: HTMLSelectElement } {
  const label = node('label', `${labelText} `);
  const select = node('select');
  select.dataset.testid = testId;
  label.append(select);
  return { label, select };
}

function multiSelectField(labelText: string, testId: string): { readonly label: HTMLLabelElement; readonly select: HTMLSelectElement } {
  const field = selectField(labelText, testId);
  field.select.multiple = true;
  field.select.size = 4;
  return field;
}

function selectedValues(select: HTMLSelectElement): string[] {
  return [...select.selectedOptions].map((option) => option.value);
}

function setStatus(root: HTMLElement, text: string, tone: 'idle' | 'good' | 'bad'): void {
  const status = root.querySelector<HTMLElement>('[data-testid="m4-status"]');
  if (!status) return;
  status.textContent = localizeUiText(text);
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
  toolbar.className = 'card m4-world-controls';
  toolbar.setAttribute('aria-label', 'M4 world controls');
  const advance = node('button', 'Advance one month');
  advance.dataset.testid = 'm4-advance';
  const exportButton = node('button', 'Export portable save');
  exportButton.dataset.testid = 'm4-export';
  const importButton = node('button', 'Import portable save');
  importButton.dataset.testid = 'm4-import';
  const importFile = node('input');
  importFile.type = 'file';
  importFile.accept = 'application/json,.json';
  importFile.hidden = true;
  importFile.dataset.testid = 'm4-import-file';
  const back = node('button', 'Return to M2');
  back.dataset.testid = 'm4-back';
  const status = node('p');
  status.dataset.testid = 'm4-status';
  status.dataset.tone = 'good';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  toolbar.append(advance, exportButton, importButton, importFile, back, status);
  root.append(toolbar);

  const travel = node('section');
  travel.className = 'card';
  travel.setAttribute('aria-labelledby', 'm4-travel-heading');
  const travelHeading = node('h2', 'Contract travel');
  travelHeading.id = 'm4-travel-heading';
  const destinationField = selectField('Destination province', 'm4-travel-destination');
  const sendTravel = node('button', 'Post travel contract');
  sendTravel.dataset.testid = 'm4-travel-to-province';
  const travelHint = node('p', 'The controlled character posts a reach-province contract. Monthly NPC assignment may send an eligible character; advance months to resolve travel.');
  travelHint.setAttribute('aria-live', 'polite');
  travel.append(travelHeading, destinationField.label, sendTravel, travelHint);
  root.append(travel);

  const captivityActions = node('section');
  captivityActions.className = 'card';
  captivityActions.setAttribute('aria-labelledby', 'm4-captivity-heading');
  const captivityHeading = node('h2', 'Captivity actions');
  captivityHeading.id = 'm4-captivity-heading';
  const attemptEscape = node('button', 'Attempt escape');
  attemptEscape.dataset.testid = 'm4-attempt-escape';
  const escapeHint = node('p');
  escapeHint.dataset.testid = 'm4-escape-hint';
  escapeHint.setAttribute('aria-live', 'polite');
  const releaseField = selectField('Captive to release', 'm4-release-target');
  const releaseCaptive = node('button', 'Release captive');
  releaseCaptive.dataset.testid = 'm4-release-captive';
  const releaseHint = node('p');
  releaseHint.dataset.testid = 'm4-release-hint';
  releaseHint.setAttribute('aria-live', 'polite');
  captivityActions.append(captivityHeading, attemptEscape, escapeHint, releaseField.label, releaseCaptive, releaseHint);
  root.append(captivityActions);

  const summary = node('section');
  summary.className = 'card';
  summary.dataset.testid = 'm4-summary';
  root.append(summary);

  const combat = node('section');
  combat.className = 'card m4-combat';
  combat.setAttribute('aria-labelledby', 'm4-combat-heading');
  combat.append(node('h2', 'Configure encounter'));
  combat.lastElementChild!.id = 'm4-combat-heading';
  const [arenaField, allyField, opponentField, modeField, objectiveField, targetField, conditionField, actionField] = [
    selectField('Arena / province', 'm4-arena'),
    multiSelectField('Allies (controlled fighter is required)', 'm4-allies'),
    multiSelectField('Opponents', 'm4-opponents'),
    selectField('Mode', 'm4-mode'),
    selectField('Objective', 'm4-objective'),
    selectField('Objective character', 'm4-objective-target'),
    selectField('First order condition', 'm4-condition'),
    selectField('First order action', 'm4-action'),
  ];
  for (const [index, arena] of arenas().entries()) {
    const option = node('option', `竞技场 ${index + 1} · ${localizeProvinceId(arena.provinceId)}`);
    option.value = arena.id;
    arenaField.select.append(option);
  }
  for (const mode of ['sparring', 'hostile'] as const) {
    const option = node('option', mode);
    option.value = mode;
    modeField.select.append(option);
  }
  for (const [value, label] of [
    ['defeat', 'Defeat opponents'], ['escape', 'Escape with an ally'],
    ['capture', 'Capture an opponent'], ['protect', 'Protect an ally'],
  ]) {
    const option = node('option', label);
    option.value = value;
    objectiveField.select.append(option);
  }
  for (const value of ['always', 'energy_below', 'vitality_below', 'ally_incapacitated', 'target_exposed', 'exit_open'] as const) {
    const option = node('option', value.replaceAll('_', ' '));
    option.value = value;
    conditionField.select.append(option);
  }
  for (const value of M4_COMBAT_ACTION_IDS) {
    const option = node('option', value);
    option.value = value;
    actionField.select.append(option);
  }
  actionField.select.value = 'strike';
  const threshold = node('input');
  threshold.type = 'number';
  threshold.min = '0';
  threshold.max = '10000';
  threshold.step = '1';
  threshold.value = '4000';
  threshold.dataset.testid = 'm4-condition-threshold';
  const thresholdLabel = node('label', 'Threshold basis points ');
  thresholdLabel.append(threshold);
  const hint = node('p', 'Use Ctrl/Cmd-click or Shift-click to select up to three fighters per side. The controlled fighter is always included as an ally. The last order is always guard.');
  hint.className = 'field-hint';
  hint.id = 'm4-team-hint';
  const startCombat = node('button', 'Start encounter');
  startCombat.dataset.testid = 'm4-start-combat';
  startCombat.setAttribute('aria-describedby', 'm4-combat-hint');
  const combatHint = node('p');
  combatHint.dataset.testid = 'm4-combat-hint';
  combatHint.id = 'm4-combat-hint';
  combatHint.setAttribute('aria-live', 'polite');
  allyField.select.setAttribute('aria-describedby', hint.id);
  opponentField.select.setAttribute('aria-describedby', hint.id);
  const outcome = node('p', 'No encounter resolved yet.');
  outcome.dataset.testid = 'm4-outcome';
  outcome.setAttribute('aria-live', 'polite');
  combat.append(arenaField.label, allyField.label, opponentField.label, modeField.label,
    objectiveField.label, targetField.label, conditionField.label, thresholdLabel, actionField.label,
    hint, startCombat, combatHint, outcome);
  root.append(combat);

  const roster = node('section');
  roster.className = 'card m4-roster';
  roster.append(node('h2', 'Roster and health'));
  roster.dataset.testid = 'm4-roster';
  root.append(roster);

  const events = node('section');
  events.className = 'card m4-event-log';
  events.append(node('h2', 'Recent events'));
  const eventList = node('ol');
  eventList.dataset.testid = 'm4-events';
  eventList.setAttribute('aria-label', 'Recent M4 events, newest first');
  events.append(eventList);
  root.append(events);

  const selectedActorId = (): string => state.politics.controlledCharacterId ?? '';
  const characterLabel = (characterId: string): string => {
    const character = state.characters.find((item) => item.characterId === characterId);
    return character ? localizeCharacterLabel(characterId, character.templateId) : '未知角色';
  };
  const coLocatedAvailable = () => {
    const actor = state.characters.find((character) => character.characterId === selectedActorId());
    return state.characters.filter((character) => character.status === 'living'
      && character.locationId === actor?.locationId && character.activeActivityId === null
      && state.healthByCharacterId[character.characterId]?.captivity === null);
  };
  const refreshTargetOptions = (): void => {
    const kind = objectiveField.select.value;
    const source = kind === 'capture' ? selectedValues(opponentField.select)
      : kind === 'escape' || kind === 'protect' ? selectedValues(allyField.select) : [];
    const previous = targetField.select.value;
    targetField.select.replaceChildren();
    for (const id of source) {
      const option = node('option', characterLabel(id));
      option.value = id;
      targetField.select.append(option);
    }
    if (source.includes(previous)) targetField.select.value = previous;
    targetField.label.hidden = kind === 'defeat';
    targetField.select.disabled = kind === 'defeat' || source.length === 0;
  };
  const refreshControls = (): void => {
    const actor = state.characters.find((character) => character.characterId === selectedActorId());
    const previousAllies = selectedValues(allyField.select);
    const previousOpponents = selectedValues(opponentField.select);
    const available = coLocatedAvailable();
    allyField.select.replaceChildren();
    for (const character of available) {
      const option = node('option', `${characterLabel(character.characterId)}${character.characterId === selectedActorId() ? ' (controlled)' : ''}`);
      option.value = character.characterId;
      option.selected = character.characterId === selectedActorId() || previousAllies.includes(character.characterId);
      allyField.select.append(option);
    }
    const allyIds = selectedValues(allyField.select);
    const allySet = new Set(allyIds);
    const opponentCandidates = available.filter((character) => !allySet.has(character.characterId));
    opponentField.select.replaceChildren();
    for (const character of opponentCandidates) {
      const option = node('option', characterLabel(character.characterId));
      option.value = character.characterId;
      option.selected = previousOpponents.length > 0
        ? previousOpponents.includes(character.characterId)
        : character === opponentCandidates[0];
      opponentField.select.append(option);
    }
    allyField.select.disabled = busy || available.length === 0;
    opponentField.select.disabled = busy || opponentCandidates.length === 0;
    for (const field of [modeField.select, objectiveField.select, conditionField.select, actionField.select]) field.disabled = busy;
    threshold.disabled = busy || !['energy_below', 'vitality_below'].includes(conditionField.select.value);
    const opponentIds = selectedValues(opponentField.select);
    refreshTargetOptions();
    const teamsValid = allyIds.length >= 1 && allyIds.length <= M4_MAX_TEAM_SIZE
      && opponentIds.length >= 1 && opponentIds.length <= M4_MAX_TEAM_SIZE;
    const sparringCapture = modeField.select.value === 'sparring' && objectiveField.select.value === 'capture';
    const encounterUsed = state.currentMonthCombatEncounterCount === 1;
    const needsTarget = objectiveField.select.value !== 'defeat';
    startCombat.disabled = busy || actor?.status !== 'living' || !teamsValid || sparringCapture || encounterUsed
      || (needsTarget && !targetField.select.value);
    arenaField.select.value = arenas().find((arena) => arena.provinceId === actor?.locationId)?.id ?? '';
    arenaField.select.disabled = true;
    if (!arenaField.select.value) startCombat.disabled = true;
    combatHint.textContent = actor?.status !== 'living' ? 'Unavailable: the controlled character is not living.'
      : encounterUsed ? 'Unavailable: this month already has its one combat encounter.'
        : available.length < 2 ? `Unavailable: no second living, unoccupied character is in ${localizeProvinceId(actor.locationId)}.`
          : !teamsValid ? `Select 1-${M4_MAX_TEAM_SIZE} allies and 1-${M4_MAX_TEAM_SIZE} opponents. Teams must be disjoint.`
          : sparringCapture ? 'Capture objectives require hostile mode.'
            : needsTarget && !targetField.select.value ? 'Choose an objective character from the selected team.'
              : 'Ready. All fighters must remain in the displayed province.';
    localizeUiDom(root);
  };
  const refreshTravel = (): void => {
    const actor = state.characters.find((character) => character.characterId === selectedActorId());
    const previousDestination = destinationField.select.value;
    destinationField.select.replaceChildren();
    for (const arena of arenas()) {
      const option = node('option', localizeProvinceId(arena.provinceId));
      option.value = arena.provinceId;
      destinationField.select.append(option);
    }
    if ([...destinationField.select.options].some((option) => option.value === previousDestination)) {
      destinationField.select.value = previousDestination;
    } else if (actor && [...destinationField.select.options].some((option) => option.value === actor.locationId)) {
      destinationField.select.value = actor.locationId;
    }
    const issuerOffice = state.politics.offices.find((office) => office.holderId === actor?.characterId);
    const issuerAccount = state.economy.accounts.find((account) => account.kind === 'settlement'
      && account.settlementId === issuerOffice?.settlementId && account.resourceId === 'shinobi-m3:resource-currency');
    sendTravel.disabled = busy || !issuerAccount || !destinationField.select.value;
    destinationField.select.disabled = busy;
    travelHint.textContent = !issuerAccount ? 'Unavailable: the controlled character needs an office currency account to issue a contract.'
      : 'The controlled character posts the contract. Monthly NPC assignment determines which eligible character accepts it.';
    localizeUiDom(root);
  };
  const refreshCaptivityActions = (): void => {
    const actorId = selectedActorId();
    const actorHealth = state.healthByCharacterId[actorId];
    const actorCaptivity = actorHealth?.captivity ?? null;
    const attempted = actorHealth?.lastEscapeAttemptMonthIndex === state.clock.monthIndex;
    attemptEscape.disabled = busy || actorCaptivity === null || attempted;
    escapeHint.textContent = actorCaptivity === null
      ? 'Unavailable: the controlled character is not a captive.'
      : attempted ? 'Unavailable: this captive already attempted escape this month.'
        : 'The controlled captive may attempt escape once this month.';

    const previous = releaseField.select.value;
    const releaseable = state.characters.filter((character) => state.healthByCharacterId[character.characterId]?.captivity !== null
      && canReleaseM4Captive(state, character.characterId));
    releaseField.select.replaceChildren();
    for (const character of releaseable) {
      const option = node('option', characterLabel(character.characterId));
      option.value = character.characterId;
      releaseField.select.append(option);
    }
    if (releaseable.some((character) => character.characterId === previous)) releaseField.select.value = previous;
    releaseField.select.disabled = busy || releaseable.length === 0;
    releaseCaptive.disabled = busy || releaseable.length === 0;
    releaseHint.textContent = releaseable.length > 0
      ? 'Only co-located captives you may release are listed.'
      : 'Unavailable: no co-located captive is held by you or covered by your combat authority.';
    localizeUiDom(root);
  };
  const render = (): void => {
    summary.dataset.worldId = state.worldId;
    summary.replaceChildren();
    summary.append(node('h2', 'World'), node('p', `${state.worldId} · month ${state.clock.monthIndex} · revision ${state.revision}`));
    roster.replaceChildren(node('h2', 'Roster and health'));
    const table = node('table');
    table.tabIndex = 0;
    table.setAttribute('aria-label', 'Roster, activity, and health details; use left and right arrow keys to scroll horizontally');
    table.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      table.scrollLeft += event.key === 'ArrowRight' ? 120 : -120;
    });
    const head = node('tr');
    for (const column of ['Character', 'Status', 'Province', 'Activity', 'Vitality', 'Energy', 'Injuries', 'Captivity']) {
      const heading = node('th', column);
      heading.scope = 'col';
      head.append(heading);
    }
    const thead = node('thead');
    thead.append(head);
    table.append(thead);
    const body = node('tbody');
    for (const character of state.characters) {
      const health = state.healthByCharacterId[character.characterId]!;
      const activity = state.activities.find(({ activityId }) => activityId === character.activeActivityId);
      const activityLabel = activity
        ? ({ train: '训练中', travel: '行程中', teach: '教学中' } as const)[activity.kind]
        : character.activeActivityId === null ? '无' : '未知';
      const row = node('tr');
      row.dataset.characterId = character.characterId;
      row.dataset.provinceId = character.locationId;
      for (const value of [
        localizeUiText(characterLabel(character.characterId) + (character.characterId === state.politics.controlledCharacterId ? ' · controlled' : '')),
        character.status,
        localizeProvinceId(character.locationId),
        activityLabel,
        String(health.vitality),
        String(health.energy),
        health.injuries.map((injury) => localizeInjury(injury.area, injury.level, injury.remainingRecoveryMonths)).join('、') || 'none',
        health.captivity ? characterLabel(health.captivity.captorCharacterId) : 'none',
      ]) row.append(node('td', value));
      body.append(row);
    }
    table.append(body);
    roster.append(table);
    eventList.replaceChildren();
    for (const event of [...state.events].slice(-12).reverse()) {
      eventList.append(node('li', `#${event.sequence} · M${event.monthIndex} · ${localizeEventType(event.type)}`));
    }
    outcome.textContent = 'No encounter resolved yet.';
    const resolved = [...state.events].reverse().find((event) => event.type === 'combat_encounter_resolved');
    if (resolved?.type === 'combat_encounter_resolved') {
      const payload = resolved.payload;
      const distances = state.events.flatMap((event) => event.type === 'combat_round_resolved'
        && event.payload.encounterId === payload.encounterId
        ? event.payload.actions.filter((action) => action.distanceAfter !== null)
          .map((action) => `第${event.payload.roundIndex}回合：${action.distanceAfter}`) : []);
      outcome.textContent = `${localizeUiText(payload.outcome)} · ${localizeUiText(payload.objectiveKind)} · ${payload.roundCount}回合 · 距离：${distances.join('、') || '未变化'} · 俘获：${payload.capturedCharacterIds.map(characterLabel).join('、') || '无'} · 逃脱：${payload.escapedCharacterIds.map(characterLabel).join('、') || '无'} · 死亡：${payload.deadCharacterIds.map(characterLabel).join('、') || '无'}`;
    }
    refreshControls();
    refreshTravel();
    refreshCaptivityActions();
    localizeUiDom(root);
  };

  const run = async (action: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    advance.disabled = true;
    exportButton.disabled = true;
    importButton.disabled = true;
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
      importButton.disabled = false;
      refreshControls();
      refreshTravel();
      refreshCaptivityActions();
    }
  };

  const executeCaptivityCommand = async (kind: 'attempt_escape' | 'release_captive', captiveCharacterId: string): Promise<void> => {
    const command = buildM4CaptivityCommand({
      state,
      commandId: deriveStableId('cmd', `m4-playtest|${state.worldId}|${state.revision}|${kind}|${captiveCharacterId}`),
      kind,
      captiveCharacterId,
    });
    const result = await client.execute(command);
    const query = await client.query({ kind: 'snapshot' });
    if (query.kind === 'snapshot') state = query.value.state;
    setStatus(root, result.status === 'applied'
      ? `${kind === 'attempt_escape' ? 'Escape attempt' : 'Captive release'} committed.`
      : result.status === 'rejected' ? `${kind === 'attempt_escape' ? 'Escape attempt' : 'Captive release'} rejected: ${localizeRejection(result.code)}`
        : 'Duplicate command replayed.', result.status === 'rejected' ? 'bad' : 'good');
  };
  attemptEscape.addEventListener('click', () => void run(async () => {
    await executeCaptivityCommand('attempt_escape', selectedActorId());
  }));
  releaseCaptive.addEventListener('click', () => void run(async () => {
    await executeCaptivityCommand('release_captive', releaseField.select.value);
  }));
  releaseField.select.addEventListener('change', refreshCaptivityActions);

  advance.addEventListener('click', () => void run(async () => {
    const outcome = await client.advance('important-events');
    state = outcome.state;
    setStatus(root, outcome.result.status === 'rejected'
      ? `Month rejected: ${localizeRejection(outcome.result.code)}`
      : outcome.result.status === 'interrupted'
        ? `Month ${outcome.result.monthIndex} committed; paused for ${outcome.result.pauseReason}`
        : `Month ${outcome.result.monthIndex} committed.`, outcome.result.status === 'rejected' ? 'bad' : 'good');
  }));

  const postTravelContract = async (payload: Record<string, unknown>): Promise<M4WorldState> => {
    const actorId = state.politics.controlledCharacterId;
    if (!actorId) throw new Error('M4 travel requires a controlled character');
    const command = m4CommandSchema.parse({
      commandId: deriveStableId('cmd', `m4-ui-travel|${state.worldId}|${state.revision}`),
      actorId,
      expectedRevision: state.revision,
      kind: 'create_contract',
      payload,
    });
    const result = await client.execute(command);
    if (result.status !== 'applied') {
      throw new Error(result.status === 'rejected' ? `Travel rejected: ${localizeRejection(result.code)}` : 'Travel command unexpectedly replayed as a duplicate');
    }
    const query = await client.query({ kind: 'snapshot' });
    if (query.kind !== 'snapshot') throw new Error('Could not refresh the M4 world after travel command');
    return query.value.state;
  };
  sendTravel.addEventListener('click', () => void run(async () => {
    const actorId = state.politics.controlledCharacterId;
    const destinationProvinceId = destinationField.select.value;
    const office = state.politics.offices.find((candidate) => candidate.holderId === actorId);
    const issuerAccount = state.economy.accounts.find((account) => account.kind === 'settlement'
      && account.settlementId === office?.settlementId && account.resourceId === 'shinobi-m3:resource-currency');
    if (!actorId || !office || !issuerAccount) throw new Error('The controlled character cannot issue a travel contract');
    state = await postTravelContract({
      actingCharacterId: actorId,
      issuerAccountId: issuerAccount.accountId,
      objective: { kind: 'reach_province', targetProvinceId: destinationProvinceId },
      deadlineMonthIndex: state.clock.monthIndex + 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
    });
    setStatus(root, `Travel contract posted for ${localizeProvinceId(destinationProvinceId)}. Advance months for NPC assignment and arrival.`, 'good');
  }));
  destinationField.select.addEventListener('change', refreshTravel);

  for (const select of [allyField.select, opponentField.select, modeField.select, objectiveField.select, conditionField.select, actionField.select]) {
    select.addEventListener('change', refreshControls);
  }
  threshold.addEventListener('input', refreshControls);

  startCombat.addEventListener('click', () => void run(async () => {
    const kind = objectiveField.select.value;
    const objective: M4CombatCommandInput['objective'] = kind === 'escape' || kind === 'capture' || kind === 'protect'
      ? { kind, characterId: targetField.select.value }
      : { kind: 'defeat' };
    const conditionKind = conditionField.select.value as M4CombatOrderCondition['kind'];
    const condition: M4CombatOrderCondition = conditionKind === 'energy_below' || conditionKind === 'vitality_below'
      ? { kind: conditionKind, thresholdBP: Number(threshold.value) }
      : { kind: conditionKind };
    const commandId = deriveStableId('cmd', `m4-playtest|${state.worldId}|${state.revision}|${Date.now()}`);
    const command = buildM4CombatCommand({
      state, commandId, allyIds: selectedValues(allyField.select), opponentIds: selectedValues(opponentField.select),
      mode: modeField.select.value as 'sparring' | 'hostile', objective,
      rule: { condition, actionId: actionField.select.value as (typeof M4_COMBAT_ACTION_IDS)[number] },
    });
    const result = await client.execute(m4CommandSchema.parse(command));
    const query = await client.query({ kind: 'snapshot' });
    if (query.kind === 'snapshot') state = query.value.state;
    setStatus(root, result.status === 'applied' || result.status === 'interrupted'
      ? `${result.status}: ${result.events.length} encounter and cascade events committed.`
      : result.status === 'rejected' ? `Combat rejected: ${localizeRejection(result.code)}` : 'Duplicate command replayed.',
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

  importButton.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', () => void run(async () => {
    const file = importFile.files?.[0];
    if (!file) return;
    const text = await file.text();
    importFile.value = '';
    state = await client.importPortable(text);
    setStatus(root, `Portable world ${state.worldId} imported and validated.`, 'good');
  }));

  back.addEventListener('click', onBack);
  render();
  return () => root.replaceChildren();
}
