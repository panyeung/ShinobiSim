import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openM5SaveStore } from '../../src/persistence/m5Store';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import type { M5CommandResult } from '../../src/simulation/core/m5Commands';
import type { M5ArchiveEvent, M5WorldState } from '../../src/simulation/core/m5Types';
import type {
  M5ArchiveHistoryPage,
  M5CharacterBiography,
  M5CharacterInspector,
  M5CharacterRoster,
  M5CharacterRosterEntry,
  M5ClanView,
  M5EngineQuery,
  M5EngineQueryResult,
  M5WorldSummary,
} from '../../src/workers/m5Protocol';
import { M5EngineService } from '../../src/workers/m5EngineService';
import { m5CharacterName, m5EventMentionsCharacter, type M5ClientPort } from '../../src/app/m5App';
import { mountM5Playtest } from '../../src/app/m5View';
import { localizeClanId, localizeEventType, M5_UI_TEXT, type M5UiTextKey } from '../../src/app/localization';

/* ------------------------------------------------------------------------- */
/* Minimal DOM                                                               */
/* ------------------------------------------------------------------------- */

interface FakeEventInit {
  readonly key?: string;
  readonly ctrlKey?: boolean;
  readonly target?: FakeElement;
}

interface FakeEvent extends FakeEventInit {
  readonly type: string;
  readonly target: FakeElement;
  defaultPrevented: boolean;
  preventDefault(): void;
}

type FakeListener = (event: FakeEvent) => void;

class FakeNode {
  readonly childNodes: FakeNode[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, FakeListener[]>();
  ownText = '';
  className = '';
  id = '';
  hidden = false;
  disabled = false;
  parentNode: FakeNode | null = null;
  tabIndex = 0;

  constructor(
    readonly ownerDocument: FakeDocument,
    readonly nodeName: string,
    readonly nodeType: number,
  ) {}

  get children(): FakeElement[] {
    return this.childNodes.filter((node): node is FakeElement => node.nodeType === 1);
  }

  get textContent(): string {
    return this.ownText + this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value: string) {
    this.ownText = value;
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
  }

  append(...nodes: Array<FakeNode | string>): void {
    for (const raw of nodes) {
      const node = typeof raw === 'string' ? new FakeText(this.ownerDocument, raw) : raw;
      node.parentNode?.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }

  removeChild(node: FakeNode): void {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    node.parentNode = null;
  }

  replaceChildren(...nodes: Array<FakeNode | string>): void {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes.length = 0;
    this.ownText = '';
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: FakeListener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatch(type: string, init: FakeEventInit = {}): FakeEvent {
    const event: FakeEvent = {
      type,
      target: init.target ?? (this as unknown as FakeElement),
      key: init.key,
      ctrlKey: init.ctrlKey,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  click(): void {
    this.dispatch('click');
  }

  focus(): void {
    this.ownerDocument.activeElement = this as unknown as FakeElement;
  }
}

class FakeText extends FakeNode {
  constructor(ownerDocument: FakeDocument, text: string) {
    super(ownerDocument, '#text', 3);
    this.ownText = text;
  }
}

class FakeElement extends FakeNode {
  readonly tagName: string;
  private _value = '';
  type = '';
  accept = '';
  autocomplete = '';
  min = '';
  max = '';
  step = '';
  placeholder = '';
  href = '';
  download = '';
  files: Array<{ text(): Promise<string> }> = [];
  multiple = false;
  size = 0;
  selected = false;
  checked = false;
  scrollLeft = 0;
  scrollTop = 0;

  constructor(ownerDocument: FakeDocument, tagName: string) {
    super(ownerDocument, tagName.toUpperCase(), 1);
    this.tagName = tagName.toUpperCase();
  }

  get options(): FakeOption[] {
    return this.children.filter((child): child is FakeOption => child.tagName === 'OPTION');
  }

  get selectedOptions(): FakeOption[] {
    return this.options.filter((option) => option.selected);
  }

  set value(value: string) {
    this._value = value;
  }

  get value(): string {
    if (this.tagName === 'SELECT') {
      const options = this.options;
      if (this._value.length > 0 && options.some((option) => option.value === this._value)) return this._value;
      return options[0]?.value ?? '';
    }
    return this._value;
  }
}

class FakeOption extends FakeElement {
  constructor(ownerDocument: FakeDocument) {
    super(ownerDocument, 'option');
  }
}

class FakeDocument {
  activeElement: FakeElement | null = null;

  createElement(tag: string): FakeElement {
    if (tag === 'option') return new FakeOption(this);
    return new FakeElement(this, tag);
  }
}

function byTestId(root: FakeNode, testId: string): FakeElement {
  const found = maybeTestId(root, testId);
  if (!found) throw new Error(`Missing test id ${testId}`);
  return found;
}

function maybeTestId(root: FakeNode, testId: string): FakeElement | null {
  if (root.nodeType === 1 && (root as FakeElement).dataset.testid === testId) return root as FakeElement;
  for (const child of root.children) {
    const found = maybeTestId(child, testId);
    if (found) return found;
  }
  return null;
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function click(element: FakeElement): void {
  element.dispatch('click');
}

/* ------------------------------------------------------------------------- */
/* Real service + archive fixture                                            */
/* ------------------------------------------------------------------------- */

const REGISTRY = createM5ContentRegistry();
const openedServices: M5EngineService[] = [];

afterEach(() => {
  for (const service of openedServices.splice(0)) service.close();
  vi.unstubAllGlobals();
});

function createService(dbName: string): M5EngineService {
  const factory = new IDBFactory();
  const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
  const service = new M5EngineService({ store, registry: REGISTRY });
  openedServices.push(service);
  return service;
}

function clientFor(service: M5EngineService): M5ClientPort {
  return {
    create: (seed) => service.create(seed),
    load: (worldId) => service.load(worldId),
    listStored: () => service.listStored(),
    migrateStored: (sourceWorldId) => service.migrateStored(sourceWorldId),
    save: () => service.save(),
    command: async (command) => await service.execute(command) as M5CommandResult,
    advance: async (command, onProgress) => await service.advance(command, onProgress),
    cancel: async (commandId) => await service.cancel(commandId),
    query: (query) => service.query(query) as Promise<M5EngineQueryResult>,
    exportPortable: (worldId) => service.exportPortable(worldId),
    importPortable: (text) => service.importPortable(text),
  };
}

function installDocument(): FakeDocument {
  const doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  return doc;
}

function syntheticEvent(input: {
  readonly sequence: number;
  readonly monthIndex: number;
  readonly type: string;
  readonly participants: ReadonlyArray<{ readonly kind: string; readonly id: string }>;
  readonly payload: Readonly<Record<string, unknown>>;
}): M5ArchiveEvent {
  return {
    eventFormatVersion: 5,
    id: `fixture-event-${String(input.sequence).padStart(6, '0')}`,
    monthIndex: input.monthIndex,
    sequence: input.sequence,
    participants: input.participants,
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'player_action',
    commandExecutionId: null,
    type: input.type,
    payload: input.payload,
  } as unknown as M5ArchiveEvent;
}

interface ArchiveFixture {
  readonly events: readonly M5ArchiveEvent[];
  readonly rolling: readonly M5ArchiveEvent[];
  readonly floor: number;
  readonly head: number;
  readonly unavailable: number;
  readonly controlledId: string;
  readonly npcId: string;
  readonly otherId: string;
  readonly clanId: string;
  page(payload: Extract<M5EngineQuery, { readonly kind: 'archive_history' }>['payload']): M5ArchiveHistoryPage;
  biography(characterId: string, limit?: number): M5CharacterBiography;
}

function eventParticipantIds(event: M5ArchiveEvent): string[] {
  if (!('participants' in event) || !Array.isArray(event.participants)) return [];
  return event.participants.flatMap((participant) => {
    if (typeof participant === 'string') return [participant];
    if (typeof participant === 'object' && participant !== null && 'id' in participant) {
      return [String((participant as { readonly id: unknown }).id)];
    }
    return [];
  });
}

function buildArchiveFixture(
  world: M5WorldState,
  summary: M5WorldSummary,
  rosterCharacters: ReadonlyArray<{ readonly characterId: string; readonly templateId: string; readonly displayNameKey: string | null; readonly locationId: string }>,
): ArchiveFixture {
  const controlledId = summary.controlledCharacterId!;
  const controlledEntry = rosterCharacters.find((entry) => entry.characterId === controlledId)!;
  const others = rosterCharacters.filter((entry) =>
    entry.characterId !== controlledId && entry.locationId === controlledEntry.locationId);
  const npcId = (others[0] ?? rosterCharacters.find((entry) => entry.characterId !== controlledId)!).characterId;
  const otherId = (others[1] ?? rosterCharacters.find((entry) => entry.characterId !== controlledId && entry.characterId !== npcId) ?? controlledEntry).characterId;
  const clanId = String(
    world.politics.clanMemberships.find((membership) =>
      String(membership.characterId) === controlledId && membership.status === 'active')?.clanId
    ?? world.politics.clans[0]!.clanId,
  );
  const events: M5ArchiveEvent[] = [];
  let sequence = 3;
  const push = (
    monthIndex: number,
    type: string,
    participants: ReadonlyArray<{ readonly kind: string; readonly id: string }>,
    payload: Readonly<Record<string, unknown>>,
  ): void => {
    events.push(syntheticEvent({ sequence, monthIndex, type, participants, payload }));
    sequence += 1;
  };
  const character = (id: string) => ({ kind: 'character', id });
  const province = 'shinobi-m1:location-hidden-leaf';

  push(0, 'training_started', [character(controlledId)], {
    characterId: controlledId, activityId: 'act-old', goalId: 'goal-old', skillId: 'taijutsu',
  });
  push(0, 'conflict_avoided', [character(controlledId), character(npcId)], {
    actingCharacterId: controlledId, opponentCharacterId: npcId, provinceId: province,
  });
  push(1, 'relationship_changed', [character(controlledId), character(npcId)], {
    fromId: controlledId, toId: npcId,
    before: { trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 },
    after: { trust: 1, affection: 0, fear: 0, obligation: 0, rivalry: 0 },
    causalEventIds: [],
  });
  push(1, 'contract_accepted', [character(controlledId)], {
    contractId: 'contract-fixture-1', recipientCharacterId: controlledId, rewardAccountId: 'acct-fixture-1',
  });
  push(2, 'combat_encounter_resolved', [character(controlledId), character(npcId)], {
    encounterId: 'encounter_fixture_1', roundCount: 1, outcome: 'objective_succeeded',
    objectiveKind: 'defeat', objectiveCharacterId: null,
    escapedCharacterIds: [], capturedCharacterIds: [], deadCharacterIds: [],
  });
  push(3, 'clan_leader_changed', [character(controlledId), { kind: 'clan', id: clanId }], {
    clanId, previousLeaderId: null, leaderId: controlledId, reason: 'vacancy',
  });
  push(4, 'controlled_character_changed', [character(controlledId), character(npcId)], {
    previousCharacterId: controlledId, nextCharacterId: npcId,
  });
  push(5, 'character_born', [character(controlledId)], { characterId: controlledId });
  push(6, 'contract_completed', [character(controlledId)], {
    contractId: 'contract-fixture-1', outcome: 'completed', settledAmount: 1,
    settledResourceId: 'shinobi-m3:resource-currency', issuerAccountId: 'acct-fixture-2',
    recipientCharacterId: controlledId, recipientAccountId: 'acct-fixture-1',
  });
  push(7, 'conflict_avoided', [character(controlledId), character(otherId)], {
    actingCharacterId: controlledId, opponentCharacterId: otherId, provinceId: province,
  });
  while (sequence <= 51) {
    push(8 + ((sequence - 11) % 4), 'activity_completed', [character(npcId)], {
      characterId: npcId, activityId: 'act-npc', goalId: 'goal-npc', outcome: 'completed',
    });
  }
  push(9, 'training_started', [character(controlledId)], {
    characterId: controlledId, activityId: 'act-new', goalId: 'goal-new', skillId: 'ninjutsu',
  });
  push(9, 'conflict_avoided', [character(controlledId), character(npcId)], {
    actingCharacterId: controlledId, opponentCharacterId: npcId, provinceId: province,
  });
  push(10, 'contract_accepted', [character(controlledId)], {
    contractId: 'contract-fixture-2', recipientCharacterId: controlledId, rewardAccountId: 'acct-fixture-1',
  });
  push(10, 'combat_encounter_started', [character(controlledId), character(npcId)], {
    encounterId: 'encounter_fixture_2', provinceId: province, arenaId: 'shinobi-m4:arena-s1',
    mode: 'sparring', objectiveKind: 'defeat', objectiveCharacterId: null,
    allyIds: [controlledId], opponentIds: [npcId], initialDistance: 'near',
  });
  push(10, 'combat_encounter_resolved', [character(controlledId), character(npcId)], {
    encounterId: 'encounter_fixture_2', roundCount: 2, outcome: 'stalemate',
    objectiveKind: 'defeat', objectiveCharacterId: null,
    escapedCharacterIds: [], capturedCharacterIds: [], deadCharacterIds: [],
  });
  push(11, 'relationship_changed', [character(controlledId), character(npcId)], {
    fromId: controlledId, toId: npcId,
    before: { trust: 1, affection: 0, fear: 0, obligation: 0, rivalry: 0 },
    after: { trust: 2, affection: 1, fear: 0, obligation: 0, rivalry: 0 },
    causalEventIds: [],
  });
  push(11, 'clan_leader_changed', [character(controlledId), character(npcId), { kind: 'clan', id: clanId }], {
    clanId, previousLeaderId: controlledId, leaderId: npcId, reason: 'succession',
  });
  push(11, 'activity_completed', [character(npcId)], {
    characterId: npcId, activityId: 'act-npc', goalId: 'goal-npc', outcome: 'completed',
  });
  push(11, 'activity_completed', [character(controlledId)], {
    characterId: controlledId, activityId: 'act-old', goalId: 'goal-old', outcome: 'completed',
  });
  const floor = 3;
  const head = 60;
  const unavailable = 2;
  const rollingStart = 56;
  const rolling = events.filter((event) => event.sequence >= rollingStart);

  const biography = (characterId: string, limit = 50) => {
    const mentions = events.filter((event) => m5EventMentionsCharacter(event, characterId));
    const counts: Record<string, number> = {};
    for (const event of mentions) counts[event.type] = (counts[event.type] ?? 0) + 1;
    const sortedCounts = Object.fromEntries(
      Object.entries(counts).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
    );
    const rosterEntry = rosterCharacters.find((entry) => entry.characterId === characterId);
    const characterRecord = world.characters.find((entry) => String(entry.characterId) === characterId);
    const activeClanId = world.politics.clanMemberships
      .filter((membership) => String(membership.characterId) === characterId && membership.status === 'active')
      .map((membership) => String(membership.clanId))
      .sort()[0] ?? null;
    const leaderOf = characterId === controlledId ? [clanId] : [];
    const parentageRecord = world.parentage.find((record) => String(record.childId) === characterId);
    return {
      revision: summary.revision,
      monthIndex: summary.monthIndex,
      characterId,
      templateId: String(characterRecord?.templateId ?? rosterEntry?.templateId ?? 'shinobi-m5:character-01'),
      displayNameKey: rosterEntry?.displayNameKey ?? null,
      status: characterRecord?.status ?? 'living' as const,
      birthMonthIndex: characterRecord?.birthMonthIndex ?? 0,
      deathMonthIndex: characterRecord?.deathMonthIndex ?? null,
      deathCause: characterRecord?.deathCause ?? null,
      archiveEventCount: mentions.length,
      eventCountsByType: sortedCounts,
      firstEventSequence: mentions[0]?.sequence ?? null,
      lastEventSequence: mentions[mentions.length - 1]?.sequence ?? null,
      recentEvents: mentions.slice(-limit),
      archive: {
        archiveFloorSequence: floor,
        headSequence: head,
        completeHistoryEventCount: events.length,
        rollingWindowEventCount: rolling.length,
        eventCountOutsideRollingWindow: mentions.filter((event) => event.sequence < rollingStart).length,
      },
      clanId: activeClanId,
      clanLeaderOf: leaderOf,
      parentage: characterId === controlledId
        ? { biologicalParentIds: [npcId], socialParentIds: [otherId], establishedMonthIndex: 0 }
        : parentageRecord === undefined
          ? null
          : {
            biologicalParentIds: parentageRecord.biologicalParentIds.map(String),
            socialParentIds: parentageRecord.socialParentIds.map(String),
            establishedMonthIndex: parentageRecord.establishedMonthIndex,
          },
    };
  };

  const page: ArchiveFixture['page'] = (payload) => {
    const filters = payload.filters ?? {};
    const types = filters.types === undefined ? null : new Set(filters.types);
    const matched = events.filter((event) => {
      if (types !== null && !types.has(event.type)) return false;
      if (filters.participantId !== undefined
        && !eventParticipantIds(event).includes(filters.participantId)) return false;
      if (filters.monthFrom !== undefined && event.monthIndex < filters.monthFrom) return false;
      if (filters.monthTo !== undefined && event.monthIndex > filters.monthTo) return false;
      return true;
    });
    const offset = payload.pageIndex * payload.pageSize;
    return {
      worldId: summary.worldId,
      revision: summary.revision,
      totalArchiveEvents: events.length,
      matchedEventCount: matched.length,
      pageIndex: payload.pageIndex,
      pageSize: payload.pageSize,
      hasPrevious: payload.pageIndex > 0,
      hasNext: offset + payload.pageSize < matched.length,
      events: offset >= matched.length ? [] : matched.slice(offset, offset + payload.pageSize),
      archiveFloorSequence: floor,
      headSequence: head,
      rollingWindowEventCount: rolling.length,
    };
  };

  return { events, rolling, floor, head, unavailable, controlledId, npcId, otherId, clanId, page, biography };
}

interface ArchiveClientControls {
  failHistory: boolean;
  failBiography: boolean;
  holdHistory: boolean;
  readonly archiveCalls: Array<Extract<M5EngineQuery, { readonly kind: 'archive_history' }>['payload']>;
  releaseHistory: (() => void) | null;
}

function archiveClient(
  service: M5EngineService,
  fixture: ArchiveFixture,
  controls: ArchiveClientControls,
): M5ClientPort {
  const base = clientFor(service);
  return {
    ...base,
    query: async (query) => {
      if (query.kind === 'world_summary') {
        const result = await base.query(query);
        if (result.kind !== 'world_summary') return result;
        return {
          kind: 'world_summary',
          value: {
            ...result.value,
            archive: {
              ...result.value.archive,
              archiveFloorSequence: fixture.floor,
              headSequence: fixture.head,
              legacyEventsUnavailable: fixture.unavailable,
              rollingWindowEventCount: fixture.rolling.length,
            },
          },
        };
      }
      if (query.kind === 'recent_events') {
        return { kind: 'recent_events', value: fixture.rolling.slice(-query.payload.limit) };
      }
      if (query.kind === 'archive_history') {
        controls.archiveCalls.push(query.payload);
        if (controls.failHistory) throw new Error('archive fixture unavailable');
        if (controls.holdHistory) {
          await new Promise<void>((resolve) => { controls.releaseHistory = resolve; });
        }
        return { kind: 'archive_history', value: fixture.page(query.payload) };
      }
      if (query.kind === 'character_biography') {
        if (controls.failBiography) throw new Error('biography fixture unavailable');
        return {
          kind: 'character_biography',
          value: fixture.biography(query.payload.characterId, query.payload.limit),
        };
      }
      if (query.kind === 'character_inspector') {
        const result = await base.query(query);
        if (result.kind !== 'character_inspector' || 'error' in result.value) return result;
        if (query.payload.characterId !== fixture.controlledId) return result;
        return {
          kind: 'character_inspector',
          value: {
            ...result.value,
            relationships: [{
              fromId: fixture.controlledId,
              toId: fixture.npcId,
              trust: 120,
              affection: 80,
              fear: 10,
              obligation: 0,
              rivalry: 5,
              updatedMonthIndex: 1,
              lastEventId: 'fixture-event-000005',
            }],
            mentorLinks: {
              teacherOf: [{
                learnerId: fixture.npcId,
                establishedMonthIndex: 1,
                educationEventId: 'evt_fixtureedu',
              }],
              learnerOf: [],
            },
            completedTeachings: {
              taught: [{
                learnerId: fixture.npcId,
                eventId: 'evt_fixtureedu',
                completedMonthIndex: 2,
              }],
              learned: [],
            },
            succession: {
              ...result.value.succession,
              biologicalParentIds: [fixture.npcId],
              socialParentIds: [fixture.otherId],
              children: [{
                characterId: fixture.npcId,
                biological: true,
                social: false,
                status: 'living',
              }],
            },
          },
        };
      }
      return await base.query(query);
    },
  };
}

async function mountWorld(
  client: M5ClientPort,
  state: M5WorldState,
): Promise<{ root: FakeElement }> {
  const doc = installDocument();
  const root = doc.createElement('div');
  mountM5Playtest(root as unknown as HTMLElement, client, state, () => undefined, {
    acquire: async () => 'owned',
    release: () => undefined,
  });
  await waitFor(() => maybeTestId(root, 'm5-summary-world-id')?.dataset.worldId === state.worldId, 'summary render');
  await waitFor(() => maybeTestId(root, 'm5-character-name') !== null, 'character panel render');
  await waitFor(() => maybeTestId(root, 'm5-status')?.textContent?.includes('M5 世界已就绪') === true, 'ready status');
  return { root };
}

function newControls(): ArchiveClientControls {
  return { failHistory: false, failBiography: false, holdHistory: false, archiveCalls: [], releaseHistory: null };
}

function historyRows(root: FakeNode): FakeElement[] {
  const body = byTestId(root, 'm5-history-events');
  return body.children.filter((child) => child.tagName === 'TR');
}

function historySequences(root: FakeNode): number[] {
  return historyRows(root)
    .map((row) => Number(row.children[0]?.textContent ?? ''))
    .filter((value) => Number.isFinite(value));
}

async function openHistory(root: FakeNode): Promise<void> {
  click(byTestId(root, 'm5-history-open'));
  await waitFor(() => historySequences(root).length > 0, 'history events loaded');
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

describe('M5 history view (complete archive browse + biographies)', () => {
  it('browses/pages newest-first archive events, filters by type/participant/month, reconciles header counts, and opens biographies from participants with old archive facts', { timeout: 120_000 }, async () => {
    const service = createService('m5-history-ui-archive');
    const world = await service.create('m5-history-ui-archive');
    const summary = await service.query({ kind: 'world_summary' });
    if (summary.kind !== 'world_summary') throw new Error('summary unavailable');
    const roster = await service.query({ kind: 'character_roster' });
    if (roster.kind !== 'character_roster') throw new Error('roster unavailable');
    const fixture = buildArchiveFixture(world, summary.value, roster.value.characters);
    const controls = newControls();
    const client = archiveClient(service, fixture, controls);
    const { root } = await mountWorld(client, world);

    const historyPanel = byTestId(root, 'm5-history');
    expect(historyPanel.textContent).toContain('客观历史');
    expect(historyPanel.textContent).toContain('完整档案');
    expect(historyPanel.textContent).toContain('感知历史');
    expect(historyPanel.textContent).toContain('未在 M5 中实现');
    expect(byTestId(root, 'm5-history-incomplete').textContent).toContain('不完整');
    expect(byTestId(root, 'm5-history-incomplete').textContent).toContain('2');

    await openHistory(root);
    await waitFor(() => byTestId(root, 'm5-history-status').textContent?.includes('已从完整档案加载') === true, 'history loaded status');
    expect(byTestId(root, 'm5-history-status').dataset.tone).toBe('good');
    const meta = byTestId(root, 'm5-history-meta').textContent ?? '';
    expect(meta).toContain('58');
    expect(meta).toContain('#3');
    expect(meta).toContain('#60');
    expect(meta).toContain('滚动窗口 5 条');
    expect(meta).toContain('不可用 2 条');

    // Newest page first: sequences 43..60 descending; archive paging is bounded.
    expect(historySequences(root)).toEqual(
      Array.from({ length: 18 }, (_, index) => 60 - index),
    );
    expect(Math.max(...controls.archiveCalls.map((call) => call.pageSize))).toBeLessThanOrEqual(200);
    expect(byTestId(root, 'm5-history-newer').disabled).toBe(true);
    expect(byTestId(root, 'm5-history-older').disabled).toBe(false);
    expect(byTestId(root, 'm5-history-page-label').textContent).toContain('第 1 / 3 页');

    // Page back to the oldest page: includes sequence 3 (month 0), older than the rolling window (56..60).
    click(byTestId(root, 'm5-history-older'));
    await waitFor(() => historySequences(root)[0] === 42, 'middle history page');
    click(byTestId(root, 'm5-history-older'));
    await waitFor(() => historySequences(root).includes(3), 'oldest archive page');
    expect(historySequences(root)[0]).toBe(22);
    expect(historySequences(root)).toEqual(Array.from({ length: 20 }, (_, index) => 22 - index));
    const oldestRow = historyRows(root).find((row) => row.children[0]?.textContent === '3')!;
    expect(oldestRow.textContent).toContain(localizeEventType('training_started'));
    expect(byTestId(root, 'm5-history-newer').disabled).toBe(false);
    expect(byTestId(root, 'm5-history-older').disabled).toBe(true);
    expect(fixture.rolling.some((event) => event.sequence === 3)).toBe(false);

    // Filtered query returns exactly the matching archive events.
    const typeSelect = byTestId(root, 'm5-history-type');
    typeSelect.value = 'conflict_avoided';
    typeSelect.dispatch('change');
    const characterSelect = byTestId(root, 'm5-history-character');
    characterSelect.value = fixture.controlledId;
    characterSelect.dispatch('change');
    const monthFrom = byTestId(root, 'm5-history-month-from');
    monthFrom.value = '0';
    monthFrom.dispatch('change');
    const monthTo = byTestId(root, 'm5-history-month-to');
    monthTo.value = '2';
    monthTo.dispatch('change');
    click(byTestId(root, 'm5-history-apply'));
    const expectedFiltered = fixture.events
      .filter((event) => event.type === 'conflict_avoided'
        && eventParticipantIds(event).includes(fixture.controlledId)
        && event.monthIndex >= 0 && event.monthIndex <= 2)
      .map((event) => event.sequence)
      .sort((left, right) => right - left);
    expect(expectedFiltered).toEqual([4]);
    await waitFor(() => historySequences(root).length === expectedFiltered.length
      && historySequences(root)[0] === 4, 'filtered history rows');
    expect(historySequences(root)).toEqual(expectedFiltered);
    expect(historyRows(root)[0]!.textContent).toContain(localizeEventType('conflict_avoided'));
    const lastFilterCall = controls.archiveCalls.at(-1)!;
    expect(lastFilterCall.filters).toEqual({
      types: ['conflict_avoided'],
      participantId: fixture.controlledId,
      monthFrom: 0,
      monthTo: 2,
    });
    expect(byTestId(root, 'm5-history-status').textContent).toContain('匹配事件');
    const filteredRow = historyRows(root)[0]!;
    expect(filteredRow.children[0]!.textContent).toBe('4');

    // Invalid month range fails clearly without issuing a query.
    const callsBeforeInvalid = controls.archiveCalls.length;
    monthFrom.value = '5';
    monthFrom.dispatch('change');
    monthTo.value = '2';
    monthTo.dispatch('change');
    click(byTestId(root, 'm5-history-apply'));
    await waitFor(() => byTestId(root, 'm5-history-status').textContent?.includes('起始月份不能晚于结束月份') === true, 'invalid range failure');
    expect(byTestId(root, 'm5-history-status').dataset.tone).toBe('bad');
    expect(controls.archiveCalls.length).toBe(callsBeforeInvalid);
    monthFrom.value = 'abc';
    monthFrom.dispatch('change');
    click(byTestId(root, 'm5-history-apply'));
    await waitFor(() => byTestId(root, 'm5-history-status').textContent?.includes('月份必须是大于等于 0 的整数') === true, 'invalid month failure');

    // Reset restores the newest page and full archive header.
    click(byTestId(root, 'm5-history-reset'));
    await waitFor(() => historySequences(root)[0] === 60, 'reset history newest page');
    expect(byTestId(root, 'm5-history-status').dataset.tone).toBe('good');

    // Jump from an event row to its participant biography (sequence 4 is on the oldest page).
    click(byTestId(root, 'm5-history-older'));
    await waitFor(() => historySequences(root)[0] === 42, 'middle page for jump');
    click(byTestId(root, 'm5-history-older'));
    await waitFor(() => historySequences(root).includes(4), 'oldest page with conflict event');
    click(byTestId(root, `m5-history-participant-4-${fixture.controlledId}`));
    await waitFor(() => byTestId(root, 'm5-history-biography').textContent?.includes('人物传记') === true
      && byTestId(root, 'm5-history-biography').textContent?.includes('档案来源与计数核对') === true, 'biography rendered');
    await waitFor(() => byTestId(root, 'm5-history-bio-status').textContent?.includes('已加载') === true, 'biography status');
    const bio = byTestId(root, 'm5-history-biography').textContent ?? '';
    const mentions = fixture.events.filter((event) => m5EventMentionsCharacter(event, fixture.controlledId));
    const outsideRolling = mentions.filter((event) => event.sequence < 56).length;
    expect(outsideRolling).toBeGreaterThan(0);
    expect(mentions[0]!.sequence).toBeLessThan(56);
    expect(byTestId(root, 'm5-history-biography').textContent).toContain('第1席位持有者');
    expect(bio).toContain('出生月份');
    expect(bio).toContain('状态：在世');
    expect(bio).toContain(`人物档案事件 ${mentions.length} 条`);
    expect(bio).toContain(`完整档案共 ${fixture.events.length} 条`);
    expect(bio).toContain('滚动窗口 5 条');
    expect(bio).toContain(`滚动窗口之外 ${outsideRolling} 条`);
    expect(bio).toContain(`最早序号 #${mentions[0]!.sequence}`);
    expect(bio).toContain('#60');
    expect(bio).toContain('分类计数核对');
    expect(bio).toContain(`与档案事件计数 ${mentions.length} 条一致`);
    expect(bio).toContain('出生与亲属');
    expect(bio).toContain('生物学父母');
    expect(bio).toContain('子女');
    expect(bio).toContain('关系');
    expect(bio).toContain('信任 120');
    expect(bio).toContain('训练与教学');
    expect(bio).toContain('教授对象');
    expect(bio).toContain('已完成教授');
    expect(bio).toContain('契约');
    expect(bio).toContain('契约创建 0');
    expect(bio).toContain('契约接受 2');
    expect(bio).toContain('战斗与避免冲突');
    expect(bio).toContain('避免冲突 3');
    expect(bio).toContain('家族归属与领导权变更');
    expect(bio).toContain(localizeClanId(fixture.clanId));
    expect(bio).toContain('家族首领变更事件 2 条');
    expect(bio).toContain('继承与控制历史');
    expect(bio).toContain('当前为受控角色');
    expect(bio).toContain('该分类最近档案事件');
    // Biography recent events include old archive event #3 from outside the rolling window.
    const trainingSection = bio.slice(bio.indexOf('训练与教学'), bio.indexOf('契约'));
    expect(trainingSection).toContain('#3');
    expect(trainingSection).toContain('#52');

    // Direct biography selection from the roster works too.
    const npcEntry = roster.value.characters.find((entry) => entry.characterId === fixture.npcId)!;
    const npcName = m5CharacterName(npcEntry);
    const firstBioStatus = byTestId(root, 'm5-history-bio-status').textContent ?? '';
    const bioSelect = byTestId(root, 'm5-history-bio-select');
    bioSelect.value = fixture.npcId;
    bioSelect.dispatch('change');
    click(byTestId(root, 'm5-history-bio-open'));
    await waitFor(() => byTestId(root, 'm5-history-bio-status').textContent !== firstBioStatus
      && byTestId(root, 'm5-history-bio-status').textContent?.includes('已加载') === true
      && byTestId(root, 'm5-history-biography').textContent?.includes(npcName) === true, 'second biography loaded');
  });

  it('shows clear loading and failure states for history and biography and recovers on retry', { timeout: 120_000 }, async () => {
    const service = createService('m5-history-ui-states');
    const world = await service.create('m5-history-ui-states');
    const summary = await service.query({ kind: 'world_summary' });
    if (summary.kind !== 'world_summary') throw new Error('summary unavailable');
    const roster = await service.query({ kind: 'character_roster' });
    if (roster.kind !== 'character_roster') throw new Error('roster unavailable');
    const fixture = buildArchiveFixture(world, summary.value, roster.value.characters);
    const controls = newControls();
    const client = archiveClient(service, fixture, controls);
    const { root } = await mountWorld(client, world);

    controls.holdHistory = true;
    click(byTestId(root, 'm5-history-open'));
    await waitFor(() => controls.releaseHistory !== null, 'history query held');
    expect(byTestId(root, 'm5-history-status').textContent).toContain('正在从完整档案加载历史');
    expect(byTestId(root, 'm5-history-open').disabled).toBe(true);
    expect(byTestId(root, 'm5-history-apply').disabled).toBe(true);
    controls.holdHistory = false;
    controls.releaseHistory!();
    controls.releaseHistory = null;
    await waitFor(() => historySequences(root).length > 0, 'history loaded after hold');
    expect(byTestId(root, 'm5-history-open').disabled).toBe(false);

    controls.failHistory = true;
    click(byTestId(root, 'm5-history-open'));
    await waitFor(() => byTestId(root, 'm5-history-status').textContent?.includes('加载历史失败') === true, 'history failure state');
    expect(byTestId(root, 'm5-history-status').dataset.tone).toBe('bad');
    expect(byTestId(root, 'm5-history-open').disabled).toBe(false);
    controls.failHistory = false;
    click(byTestId(root, 'm5-history-open'));
    await waitFor(() => byTestId(root, 'm5-history-status').textContent?.includes('已从完整档案加载') === true, 'history recovered');

    controls.failBiography = true;
    click(byTestId(root, 'm5-history-bio-open'));
    await waitFor(() => byTestId(root, 'm5-history-bio-status').textContent?.includes('加载人物传记失败') === true, 'biography failure state');
    expect(byTestId(root, 'm5-history-bio-status').dataset.tone).toBe('bad');
    controls.failBiography = false;
    click(byTestId(root, 'm5-history-bio-open'));
    await waitFor(() => byTestId(root, 'm5-history-bio-status').textContent?.includes('已加载') === true, 'biography recovered');
    expect(byTestId(root, 'm5-history-bio-status').dataset.tone).toBe('good');
  });

  it('disambiguates duplicate 凌风 records in the event feed, history rows, biography and succession line', { timeout: 120_000 }, async () => {
    const service = createService('m5-history-ui-duplicate-names');
    const world = await service.create('m5-history-ui-duplicate-names');
    const base = clientFor(service);
    const summaryQuery = await base.query({ kind: 'world_summary' });
    if (summaryQuery.kind !== 'world_summary') throw new Error('summary unavailable');
    const rosterQuery = await base.query({ kind: 'character_roster' });
    if (rosterQuery.kind !== 'character_roster') throw new Error('roster unavailable');
    const clanQuery = await base.query({ kind: 'clan_view' });
    if (clanQuery.kind !== 'clan_view') throw new Error('clan view unavailable');
    const initialControlledId = summaryQuery.value.controlledCharacterId;
    if (initialControlledId === null) throw new Error('controlled character unavailable');
    const inspectorQuery = await base.query({ kind: 'character_inspector', payload: { characterId: initialControlledId } });
    if (inspectorQuery.kind !== 'character_inspector') throw new Error('inspector unavailable');
    const baseInspector = inspectorQuery.value;
    if ('error' in baseInspector) throw new Error('inspector unavailable');
    const biographyQuery = await base.query({
      kind: 'character_biography',
      payload: { characterId: initialControlledId, limit: 200 },
    });
    if (biographyQuery.kind !== 'character_biography') throw new Error('biography unavailable');
    const baseBiography = biographyQuery.value;
    if ('error' in baseBiography) throw new Error('biography unavailable');

    const duplicateKey = 'character.m5.01';
    const DEAD_ID = 'character_ab7c3d30f576';
    const NEWBORN_ID = 'character_10d6b8ca7c47';
    const OTHER_ID = 'character_010203040506';
    const clanBase = clanQuery.value.clans[0]!;
    const clanId = clanBase.clanId;
    const template = rosterQuery.value.characters.find((entry) => entry.characterId === initialControlledId)
      ?? rosterQuery.value.characters[0]!;
    const dead: M5CharacterRosterEntry = {
      ...template,
      characterId: DEAD_ID,
      templateId: 'shinobi-m5:character-01',
      displayNameKey: duplicateKey,
      status: 'deceased',
      controlled: false,
      ageMonths: 360,
      deathMonthIndex: 2,
      deathCause: 'age',
      activity: null,
      clanId,
      isClanLeader: false,
      clanLeaderOf: [],
    };
    const newborn: M5CharacterRosterEntry = {
      ...template,
      characterId: NEWBORN_ID,
      templateId: 'shinobi-m5:character-01',
      displayNameKey: duplicateKey,
      status: 'living',
      controlled: true,
      ageMonths: 12,
      deathMonthIndex: null,
      deathCause: null,
      activity: null,
      clanId,
      isClanLeader: true,
      clanLeaderOf: [clanId],
    };
    const other: M5CharacterRosterEntry = {
      ...template,
      characterId: OTHER_ID,
      templateId: 'shinobi-m5:character-02',
      displayNameKey: 'character.m5.02',
      status: 'living',
      controlled: false,
      ageMonths: 24,
      deathMonthIndex: null,
      deathCause: null,
      activity: null,
      clanId,
      isClanLeader: false,
      clanLeaderOf: [],
    };
    const fixtureRoster: M5CharacterRoster = {
      revision: world.revision,
      monthIndex: 2,
      controlledCharacterId: NEWBORN_ID,
      focusCharacterId: NEWBORN_ID,
      characters: [dead, newborn, other],
    };
    const fixtureSummary: M5WorldSummary = {
      ...summaryQuery.value,
      revision: world.revision,
      monthIndex: 2,
      controlledCharacterId: NEWBORN_ID,
      controlledCharacter: newborn,
      archive: {
        ...summaryQuery.value.archive,
        archiveFloorSequence: 1,
        headSequence: 4,
        legacyEventsUnavailable: 0,
        rollingWindowEventCount: 4,
      },
    };
    const events = [
      syntheticEvent({
        sequence: 1,
        monthIndex: 1,
        type: 'character_born',
        participants: [{ kind: 'character', id: NEWBORN_ID }],
        payload: { characterId: NEWBORN_ID },
      }),
      syntheticEvent({
        sequence: 2,
        monthIndex: 2,
        type: 'controlled_character_changed',
        participants: [{ kind: 'character', id: DEAD_ID }, { kind: 'character', id: NEWBORN_ID }],
        payload: { previousCharacterId: DEAD_ID, nextCharacterId: NEWBORN_ID },
      }),
      syntheticEvent({
        sequence: 3,
        monthIndex: 2,
        type: 'character_died',
        participants: [{ kind: 'character', id: DEAD_ID }],
        payload: { characterId: DEAD_ID, cause: 'age' },
      }),
      syntheticEvent({
        sequence: 4,
        monthIndex: 2,
        type: 'clan_leader_changed',
        participants: [
          { kind: 'character', id: DEAD_ID },
          { kind: 'character', id: NEWBORN_ID },
          { kind: 'clan', id: clanId },
        ],
        payload: { clanId, previousLeaderId: DEAD_ID, leaderId: NEWBORN_ID, reason: 'succession' },
      }),
    ];
    const memberView = (item: M5CharacterRosterEntry, isLeader: boolean) => ({
      characterId: item.characterId,
      templateId: item.templateId,
      displayNameKey: item.displayNameKey,
      status: item.status,
      ageMonths: item.ageMonths,
      professionId: item.professionId,
      bloodlineId: item.bloodlineId,
      membershipStatus: 'active' as const,
      isLeader,
      officeIds: [],
    });
    const fixtureClanView: M5ClanView = {
      revision: world.revision,
      monthIndex: 2,
      clans: [{
        ...clanBase,
        leaderCharacterId: NEWBORN_ID,
        members: [memberView(dead, false), memberView(newborn, true), memberView(other, false)],
        activeMemberCount: 3,
        livingActiveMemberCount: 2,
      }],
    };
    const inspectorFor = (characterId: string): M5CharacterInspector => {
      const selected = fixtureRoster.characters.find((item) => item.characterId === characterId) ?? other;
      const isNewborn = selected.characterId === NEWBORN_ID;
      return {
        ...baseInspector,
        revision: world.revision,
        monthIndex: 2,
        characterId: selected.characterId,
        character: selected,
        goals: [],
        relationships: [],
        mentorLinks: { teacherOf: [], learnerOf: [] },
        completedTeachings: { taught: [], learned: [] },
        techniques: [],
        succession: {
          ...baseInspector.succession,
          controlled: isNewborn,
          clanLeaderOf: isNewborn ? [clanId] : [],
          biologicalParentIds: isNewborn ? [DEAD_ID] : [],
          socialParentIds: [],
          children: [],
          successors: [],
        },
      };
    };
    const biographyFor = (characterId: string): M5CharacterBiography => {
      const selected = fixtureRoster.characters.find((item) => item.characterId === characterId) ?? other;
      const mentions = events.filter((event) => eventParticipantIds(event).includes(characterId));
      const counts: Record<string, number> = {};
      for (const event of mentions) counts[event.type] = (counts[event.type] ?? 0) + 1;
      return {
        ...baseBiography,
        revision: world.revision,
        monthIndex: 2,
        characterId: selected.characterId,
        templateId: selected.templateId,
        displayNameKey: selected.displayNameKey,
        status: selected.status,
        birthMonthIndex: 0,
        deathMonthIndex: selected.deathMonthIndex,
        deathCause: selected.deathCause,
        archiveEventCount: mentions.length,
        eventCountsByType: counts,
        firstEventSequence: mentions[0]?.sequence ?? null,
        lastEventSequence: mentions[mentions.length - 1]?.sequence ?? null,
        recentEvents: mentions,
        archive: {
          archiveFloorSequence: 1,
          headSequence: 4,
          completeHistoryEventCount: events.length,
          rollingWindowEventCount: events.length,
          eventCountOutsideRollingWindow: 0,
        },
        clanId,
        clanLeaderOf: selected.characterId === NEWBORN_ID ? [clanId] : [],
        parentage: selected.characterId === NEWBORN_ID
          ? { biologicalParentIds: [DEAD_ID], socialParentIds: [], establishedMonthIndex: 0 }
          : null,
      };
    };
    const archivePage = (payload: Extract<M5EngineQuery, { readonly kind: 'archive_history' }>['payload']): M5ArchiveHistoryPage => {
      const filters = payload.filters ?? {};
      const types = filters.types === undefined ? null : new Set(filters.types);
      const matched = events.filter((event) => {
        if (types !== null && !types.has(event.type)) return false;
        if (filters.participantId !== undefined && !eventParticipantIds(event).includes(filters.participantId)) return false;
        if (filters.monthFrom !== undefined && event.monthIndex < filters.monthFrom) return false;
        if (filters.monthTo !== undefined && event.monthIndex > filters.monthTo) return false;
        return true;
      });
      const offset = payload.pageIndex * payload.pageSize;
      return {
        worldId: world.worldId,
        revision: world.revision,
        totalArchiveEvents: events.length,
        matchedEventCount: matched.length,
        pageIndex: payload.pageIndex,
        pageSize: payload.pageSize,
        hasPrevious: payload.pageIndex > 0,
        hasNext: offset + payload.pageSize < matched.length,
        events: offset >= matched.length ? [] : matched.slice(offset, offset + payload.pageSize),
        archiveFloorSequence: 1,
        headSequence: 4,
        rollingWindowEventCount: events.length,
      };
    };
    const fixtureClient: M5ClientPort = {
      ...base,
      query: async (query) => {
        if (query.kind === 'world_summary') return { kind: 'world_summary', value: fixtureSummary };
        if (query.kind === 'character_roster') return { kind: 'character_roster', value: fixtureRoster };
        if (query.kind === 'clan_view') return { kind: 'clan_view', value: fixtureClanView };
        if (query.kind === 'recent_events') return { kind: 'recent_events', value: events.slice(-query.payload.limit) };
        if (query.kind === 'archive_history') return { kind: 'archive_history', value: archivePage(query.payload) };
        if (query.kind === 'character_inspector') {
          return { kind: 'character_inspector', value: inspectorFor(query.payload.characterId) };
        }
        if (query.kind === 'character_biography') {
          return { kind: 'character_biography', value: biographyFor(query.payload.characterId) };
        }
        return await base.query(query);
      },
    };

    const { root } = await mountWorld(fixtureClient, world);

    expect(byTestId(root, 'm5-summary-controlled').textContent).toBe('凌风（ca7c47）');
    expect(byTestId(root, 'm5-character-name').textContent).toBe('凌风（ca7c47）');
    expect(byTestId(root, 'm5-character-panel').textContent).toContain('生物学父母：凌风（30f576）');

    const feed = byTestId(root, 'm5-events').textContent ?? '';
    expect(feed).toContain('凌风（30f576） 去世');
    expect(feed).toContain('控制角色变更：凌风（30f576） → 凌风（ca7c47）');
    expect(feed).toContain('凌风（ca7c47） 出生');

    const leadership = byTestId(root, 'm5-leadership-history').textContent ?? '';
    expect(leadership).toContain('凌风（30f576） → 凌风（ca7c47）（继任）');
    expect(byTestId(root, 'm5-clan-content').textContent).toContain('当前首领：凌风（ca7c47）');

    await openHistory(root);
    const historyPanel = byTestId(root, 'm5-history').textContent ?? '';
    const deathRow = historyRows(root).find((row) => row.dataset.eventType === 'character_died');
    expect(deathRow?.textContent).toContain('凌风（30f576） 去世');
    const leaderRow = historyRows(root).find((row) => row.dataset.eventType === 'clan_leader_changed');
    expect(leaderRow?.textContent).toContain('凌风（30f576） → 凌风（ca7c47）');
    expect(historyPanel).toContain('凌风（30f576）');
    expect(historyPanel).toContain('凌风（ca7c47）');

    const deadButton = byTestId(root, `m5-history-participant-3-${DEAD_ID}`);
    expect(deadButton.textContent).toBe('凌风（30f576）');
    click(deadButton);
    await waitFor(
      () => byTestId(root, 'm5-history-bio-status').textContent?.includes('已加载') === true
        && byTestId(root, 'm5-history-biography').textContent?.includes('人物：凌风（30f576）') === true,
      'duplicate-name biography loaded',
    );
    expect(byTestId(root, 'm5-history-biography').textContent).toContain('凌风（30f576） 去世');
  });

  it('localizes every history helper key and keeps Chinese copy out of m5History source', () => {
    const source = readFileSync(new URL('../../src/app/m5History.ts', import.meta.url), 'utf8');
    const keys = [...source.matchAll(/'m5\.[A-Za-z0-9_.]+'/g)].map((match) => match[0].slice(1, -1));
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(M5_UI_TEXT[key as M5UiTextKey], key).toBeDefined();
    expect(source).not.toMatch(/[\u3400-\u9fff]/);
  });

  it('opens the archive history view from the normal M5 entry path', { timeout: 120_000 }, async () => {
    vi.resetModules();
    const service = createService('m5-history-normal-entry');
    const baseClient = clientFor(service);
    const fakeClient = { ...baseClient, close: vi.fn() };
    vi.doMock('../../src/app/styles.css', () => ({}));
    vi.doMock('../../src/workers/engineClient', () => ({
      createEngineClient: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/workers/m3EngineClient', () => ({
      createM3EngineClient: () => ({
        close: vi.fn(), create: vi.fn(), load: vi.fn(), query: vi.fn(), execute: vi.fn(), advance: vi.fn(),
      }),
    }));
    vi.doMock('../../src/workers/m5EngineClient', () => ({
      createM5EngineClient: () => fakeClient,
    }));
    vi.doMock('../../src/persistence/store', () => ({
      openSaveStore: () => ({ close: vi.fn() }),
    }));
    vi.doMock('../../src/persistence/worldLock', () => ({
      createWorldLock: () => ({ locked: false }),
    }));
    vi.doMock('../../src/app/diagnosticApp', () => ({
      DiagnosticApp: class { dispose(): void { /* noop */ } },
    }));
    vi.doMock('../../src/app/view', () => ({
      createM3ViewActions: () => ({}),
      mountDiagnosticApp: () => () => undefined,
    }));

    const doc = new FakeDocument();
    const root = doc.createElement('div');
    const storage = new Map<string, string>();
    vi.stubGlobal('document', {
      querySelector: () => root,
      createElement: (tag: string) => doc.createElement(tag),
    });
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      addEventListener: vi.fn(),
    });
    vi.stubGlobal('navigator', { locks: {} });

    await import('../../src/app/main');
    const seedInput = byTestId(root, 'm5-seed');
    seedInput.value = 'm5-history-normal-entry';
    click(byTestId(root, 'm5-create'));
    await waitFor(() => maybeTestId(root, 'm5-history') !== null, 'history panel mounted from normal entry');
    await waitFor(() => maybeTestId(root, 'm5-summary-seed')?.textContent === 'm5-history-normal-entry', 'M5 world summary from normal entry');
    await waitFor(() => byTestId(root, 'm5-status').textContent?.includes('M5 世界已就绪') === true, 'normal entry ready');
    expect(byTestId(root, 'm5-history').textContent).toContain('客观历史');
    click(byTestId(root, 'm5-history-open'));
    await waitFor(() => historySequences(root).length > 0, 'normal entry archive events');
    expect(byTestId(root, 'm5-history-status').dataset.tone).toBe('good');
    expect(byTestId(root, 'm5-history-meta').textContent).toMatch(/档案保留：共 \d+ 条/);

    vi.doUnmock('../../src/app/styles.css');
    vi.doUnmock('../../src/workers/engineClient');
    vi.doUnmock('../../src/workers/m3EngineClient');
    vi.doUnmock('../../src/workers/m5EngineClient');
    vi.doUnmock('../../src/persistence/store');
    vi.doUnmock('../../src/persistence/worldLock');
    vi.doUnmock('../../src/app/diagnosticApp');
    vi.doUnmock('../../src/app/view');
  });
});
