import { describe, expect, it } from 'vitest';

import {
  executeM9Command,
  validateM9WorldState,
  type M9ArchiveBudgetContext,
  type M9CommandOutcome,
} from '../../src/simulation/core/m9Engine';
import {
  M9_COMMAND_EVENT_CAPS,
  M9_COMMAND_KINDS,
  M9_REJECTION_CODES,
} from '../../src/simulation/core/m9Commands';
import {
  M8_COMMAND_EVENT_CAPS,
  M8_COMMAND_KINDS,
  M8_REJECTION_CODES,
} from '../../src/simulation/core/m8Commands';
import { M7_COMMAND_KINDS } from '../../src/simulation/core/m7Commands';
import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import {
  createM9WorldStateSchema,
  deriveM9ControllerId,
  deriveM9WorldId,
  hashM9WorldState,
} from '../../src/simulation/core/m9State';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_MAX_ADVANCE_RESULT_EVENTS,
  M9_MONTH_EVENT_CAP,
  M9_SCHEMA_VERSION,
  m9WorldUpgradedEventSchema,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import type { ContentManifest, ContentRegistry } from '../../src/simulation/core/registry';

const REGISTRY: ContentRegistry = createM9ContentRegistry();
const SCHEMA = createM9WorldStateSchema();

interface BuildOptions {
  readonly origin?: string;
  readonly monthIndex?: number;
}

/**
 * Builds a schema-11 standard world from the frozen M8 bootstrap (the C4
 * `createM9World` factory is not yet in this lane): retagged frozen slices,
 * M9 identity, `shinobi-m9@1.0.0` manifest, one v9 `world_upgraded` marker and
 * the empty `rules` slice.
 */
function buildM9World(seed: string, options: BuildOptions = {}): M9WorldState {
  const origin = options.origin ?? 'new';
  const monthIndex = options.monthIndex ?? 0;
  const manifest: ContentManifest = REGISTRY.manifest();
  const m8 = createM8World({ seed, registry: REGISTRY });
  const worldId = deriveM9WorldId({ contentHash: manifest.hash, seed, origin: origin as never });
  const controllerId = deriveM9ControllerId(worldId, seed);
  const markerSequence = m8.eventSequence + 1;
  const marker = m9WorldUpgradedEventSchema.parse({
    eventFormatVersion: M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m8.worldId,
      sourceEngineVersion: '0.10.0',
      sourceSchemaVersion: 10,
      sourceArchiveFloorSequence: m8.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m8.legacyEventsUnavailable,
      sourceHistoryDigest: 'e'.repeat(64),
      targetEngineVersion: M9_ENGINE_VERSION,
      targetSchemaVersion: M9_SCHEMA_VERSION,
      targetOrigin: origin,
      targetContentVersion: M9_CONTENT_PACK_VERSION,
      targetContentHash: manifest.hash,
      migrationId: 'f'.repeat(64),
    },
  });
  const events = [...(m8.events as unknown as unknown[]), marker];
  return {
    ...(structuredClone(m8) as unknown as Record<string, unknown>),
    schemaVersion: M9_SCHEMA_VERSION,
    engineVersion: M9_ENGINE_VERSION,
    clock: { ...m8.clock, monthIndex },
    tickCount: monthIndex,
    worldId,
    controllerId,
    origin,
    content: manifest,
    events,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: { ...m8.diagnostics, eventsDropped: markerSequence - events.length },
    currentMonthEventCount: events.filter((event) =>
      (event as { readonly monthIndex: number }).monthIndex === monthIndex).length,
    rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} },
  } as unknown as M9WorldState;
}

function actorOf(state: M9WorldState): string {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error('M9 test world has no controlled character');
  return actor;
}

function otherLiving(state: M9WorldState, exclude: string): string {
  const other = state.characters.find((character) => character.characterId !== exclude && character.status === 'living');
  if (other === undefined) throw new Error('fresh world needs two living characters');
  return other.characterId;
}

function contractFactsFor(state: M9WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

interface ArchiveSource {
  readonly worldId: string;
  readonly revision: number;
  readonly clock: { readonly monthIndex: number };
  readonly contracts: readonly { readonly contractId: string }[];
  readonly economy: { readonly ledger: readonly { readonly monthIndex: number }[] };
}

function nextArchive(state: ArchiveSource): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state as M9WorldState) as M9ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function contractIdOf(event: M9ArchiveEvent): string | null {
  const participants = (event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [];
  const participant = participants.find((entry) => entry.kind === 'contract' && typeof entry.id === 'string');
  if (participant?.id) return participant.id;
  const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
  return typeof payload?.contractId === 'string' ? payload.contractId : null;
}

function currentArchive(state: M9WorldState): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m9-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M9ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M9ArchiveEvent[]>();
  for (const event of current) {
    const fields = fieldsOf(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions = current.flatMap((event) => {
    const fields = fieldsOf(event);
    if (!fields) return [];
    const { budgetClass, commandExecutionId } = fields;
    let source: string;
    if (commandExecutionId === null) {
      source = budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    return [{
      budgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
        : null,
    }];
  });
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M9ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function expectValid(state: M9WorldState): void {
  expect(validateM9WorldState(state), JSON.stringify(validateM9WorldState(state)?.slice(0, 4))).toBeNull();
  expect(SCHEMA.safeParse(state).success).toBe(true);
}

let commandCounter = 0;
function sendRaw(
  state: M9WorldState,
  command: Record<string, unknown>,
  options: { readonly archive?: M9ArchiveBudgetContext } = {},
): M9CommandOutcome {
  const outcome = executeM9Command(state, command, options.archive ?? currentArchive(state));
  expectValid(outcome.state);
  if (outcome.result.status === 'rejected') {
    expect(outcome.state).toBe(state);
    expect(hashM9WorldState(outcome.state)).toBe(hashM9WorldState(state));
  }
  return outcome;
}

function send(
  state: M9WorldState,
  kind: string,
  payload: Record<string, unknown>,
  options: {
    readonly commandId?: string;
    readonly actorId?: string;
    readonly expectedRevision?: number;
    readonly archive?: M9ArchiveBudgetContext;
  } = {},
): M9CommandOutcome {
  const commandId = options.commandId ?? `m9-cmd-test-${(commandCounter += 1)}`;
  return sendRaw(state, {
    commandId,
    actorId: options.actorId ?? actorOf(state),
    expectedRevision: options.expectedRevision ?? state.revision,
    kind,
    payload,
  }, options);
}

function sendSelection(
  state: M9WorldState,
  characterId: string,
  options: { readonly commandId?: string; readonly archive?: M9ArchiveBudgetContext } = {},
): M9CommandOutcome {
  return sendRaw(state, {
    kind: 'select_start_character',
    commandId: options.commandId ?? `m9-select-test-${(commandCounter += 1)}`,
    actorId: 'player',
    characterId,
  }, options);
}

function rejectedCode(outcome: M9CommandOutcome): string {
  if (outcome.result.status !== 'rejected') throw new Error(`expected rejected, got ${outcome.result.status}`);
  return outcome.result.code;
}

function applied(outcome: M9CommandOutcome): { state: M9WorldState; events: M9ArchiveEvent[] } {
  if (outcome.result.status !== 'applied') {
    throw new Error(`expected applied, got ${outcome.result.status}: ${JSON.stringify(outcome.result)}`);
  }
  return { state: outcome.state, events: outcome.result.events };
}

interface EventView {
  readonly id: string;
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly eventFormatVersion: number;
  readonly budgetClass: string;
  readonly commandExecutionId: string | null;
  readonly visibility: string;
  readonly participants: readonly { readonly kind: string; readonly id: string }[];
  readonly causalRefs: readonly string[];
  readonly payload: unknown;
}

function view(event: M9ArchiveEvent): EventView {
  return event as unknown as EventView;
}

function selectionEvents(state: M9WorldState): M9ArchiveEvent[] {
  return state.events.filter((event) => event.type === 'historical_start_selected');
}

describe('M9 public command contract (design §8.1, M9-T-08)', () => {
  it('keeps the frozen ten-command surface, rejection codes and event caps identical to M8', () => {
    expect(M9_COMMAND_KINDS).toEqual(M8_COMMAND_KINDS);
    expect(M9_COMMAND_KINDS).toHaveLength(M7_COMMAND_KINDS.length + 1);
    expect(M9_COMMAND_KINDS).toContain('select_start_character');
    expect(M9_REJECTION_CODES).toEqual(M8_REJECTION_CODES);
    expect(Object.keys(M9_COMMAND_EVENT_CAPS).sort()).toEqual([...M9_COMMAND_KINDS].sort());
    for (const kind of M8_COMMAND_KINDS) {
      if (kind === 'advance') continue;
      expect(M9_COMMAND_EVENT_CAPS[kind], `cap ${kind}`).toBe(M8_COMMAND_EVENT_CAPS[kind]);
    }
    expect(M9_COMMAND_EVENT_CAPS.advance).toBe(M9_MAX_ADVANCE_RESULT_EVENTS);
    expect(M9_COMMAND_EVENT_CAPS.advance).toBe(M9_MONTH_EVENT_CAP * 600);
    expect(M9_COMMAND_EVENT_CAPS.advance).toBeGreaterThan(M8_COMMAND_EVENT_CAPS.advance);
  });

  it('rejects unknown kinds, strict envelope violations and stale/unauthorized commands', () => {
    const state = buildM9World('m9-commands-guards');
    for (const kind of ['set_focus', 'start_combat', 'm9_unknown']) {
      const outcome = sendRaw(state, {
        commandId: `m9-bad-kind-${kind}`,
        actorId: actorOf(state),
        expectedRevision: state.revision,
        kind,
        payload: {},
      });
      expect(rejectedCode(outcome), kind).toBe('INVALID_COMMAND');
    }
    const stale = send(state, 'advance', { months: 1, interruptionPolicy: 'none' }, {
      expectedRevision: state.revision + 1,
      commandId: 'm9-cmd-stale',
    });
    expect(rejectedCode(stale)).toBe('STALE_REVISION');
    const wrongActor = sendRaw(state, {
      commandId: 'm9-cmd-wrong-actor',
      actorId: otherLiving(state, actorOf(state)),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(rejectedCode(wrongActor)).toBe('UNAUTHORIZED_ACTOR');
    const extraField = sendRaw(state, {
      commandId: 'm9-cmd-extra-field',
      actorId: actorOf(state),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none', extra: true },
    });
    expect(rejectedCode(extraField)).toBe('INVALID_COMMAND');
  });

  it('keeps duplicate command ids idempotent and refuses payload reuse', () => {
    const state = buildM9World('m9-commands-duplicate');
    const command = {
      commandId: 'm9-cmd-dup-1',
      actorId: actorOf(state),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    };
    const first = applied(executeM9Command(state, command, currentArchive(state)));
    const replay = executeM9Command(first.state, command, currentArchive(first.state));
    expect(replay.result.status).toBe('duplicate');
    if (replay.result.status === 'duplicate') expect(replay.result.duplicate).toBe(true);
    expect(replay.state).toBe(first.state);
    expect(hashM9WorldState(replay.state)).toBe(hashM9WorldState(first.state));

    const reused = executeM9Command(first.state, {
      ...command,
      payload: { months: 2, interruptionPolicy: 'none' },
    }, currentArchive(first.state));
    expect(rejectedCode(reused)).toBe('COMMAND_ID_REUSED');
    expect(reused.state).toBe(first.state);
  });
});

describe('select_start_character matrix on the M9 engine (design §5.2)', () => {
  it('applies at month 0 for a new world: one v9 event, controlled character switched, revision +1', () => {
    const state = buildM9World('m9-select-apply');
    const before = hashM9WorldState(state);
    const previous = actorOf(state);
    const next = otherLiving(state, previous);
    const commandId = 'm9-select-apply-1';
    const outcome = sendSelection(state, next, { commandId });
    const { state: after, events } = applied(outcome);

    expect(after.politics.controlledCharacterId).toBe(next);
    expect(after.revision).toBe(state.revision + 1);
    expect(hashM9WorldState(after)).not.toBe(before);
    expect(events).toHaveLength(1);
    const event = view(events[0]!);
    expect(event.type).toBe('historical_start_selected');
    expect(event.eventFormatVersion).toBe(M9_EVENT_FORMAT_VERSION);
    expect(event.monthIndex).toBe(0);
    expect(event.sequence).toBe(state.eventSequence + 1);
    expect(event.budgetClass).toBe('public_command');
    expect(event.commandExecutionId).toBe(commandId);
    expect(event.visibility).toBe('objective');
    expect(event.causalRefs).toEqual([]);
    expect(event.participants).toEqual([
      { kind: 'character', id: next },
      { kind: 'character', id: previous },
    ].sort((left, right) => compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id)));
    expect(event.payload).toEqual({
      previousCharacterId: previous,
      nextCharacterId: next,
      prehistoryMonths: 0,
    });
    expect(selectionEvents(after)).toHaveLength(1);
    expect(after.commandLog.find((entry) => entry.commandId === commandId))
      .toMatchObject({ commandId, revisionAfter: after.revision, monthsAdvanced: 0 });
    expect(after.commandLog.at(-1)?.commandId).toBe(commandId);
    expectValid(after);
  });

  it('supports selecting the current controlled character and observer starts without a previous id', () => {
    const state = buildM9World('m9-select-same');
    const controlled = actorOf(state);
    const same = applied(sendSelection(state, controlled, { commandId: 'm9-select-same-1' }));
    expect(same.state.politics.controlledCharacterId).toBe(controlled);
    expect(view(same.events[0]!).payload).toEqual({
      previousCharacterId: controlled, nextCharacterId: controlled, prehistoryMonths: 0,
    });

    const observer = structuredClone(state);
    observer.politics.controlledCharacterId = null;
    expectValid(observer);
    const target = otherLiving(observer, controlled);
    const picked = applied(sendSelection(observer, target, { commandId: 'm9-select-observer-1' }));
    expect(picked.state.politics.controlledCharacterId).toBe(target);
    expect(view(picked.events[0]!).payload).toEqual({
      previousCharacterId: null, nextCharacterId: target, prehistoryMonths: 0,
    });
    expect(view(picked.events[0]!).participants).toEqual([{ kind: 'character', id: target }]);
    expectValid(picked.state);
  });

  it('rejects a second selection in the start month and after any month advance without touching state', () => {
    const state = buildM9World('m9-select-closed');
    const previous = actorOf(state);
    const firstTarget = otherLiving(state, previous);
    const first = applied(sendSelection(state, firstTarget, { commandId: 'm9-select-closed-1' }));
    const beforeHash = hashM9WorldState(first.state);
    const second = sendSelection(first.state, previous, { commandId: 'm9-select-closed-2' });
    expect(rejectedCode(second)).toBe('HISTORICAL_SELECTION_CLOSED');
    expect(second.state).toBe(first.state);
    expect(hashM9WorldState(second.state)).toBe(beforeHash);
    expect(selectionEvents(first.state)).toHaveLength(1);

    const fresh = buildM9World('m9-select-after-advance');
    const target = otherLiving(fresh, actorOf(fresh));
    const advanced = applied(send(fresh, 'advance', { months: 1, interruptionPolicy: 'none' }));
    expect(advanced.state.clock.monthIndex).toBe(1);
    expect(selectionEvents(advanced.state)).toHaveLength(0);
    const late = sendSelection(advanced.state, target);
    expect(rejectedCode(late)).toBe('HISTORICAL_SELECTION_CLOSED');
    expect(late.state).toBe(advanced.state);
    expect(selectionEvents(late.state)).toHaveLength(0);
  });

  it('maps missing and deceased targets to CHARACTER_UNAVAILABLE and strict payload violations to INVALID_COMMAND', () => {
    const state = buildM9World('m9-select-unavailable');
    expect(rejectedCode(sendSelection(state, 'character_missing'))).toBe('CHARACTER_UNAVAILABLE');

    const staged = structuredClone(state);
    const victim = otherLiving(staged, actorOf(staged));
    const record = staged.characters.find((character) => character.characterId === victim)!;
    const victimGoalIds = new Set(record.goalIds);
    record.status = 'deceased';
    record.deathMonthIndex = 0;
    record.deathCause = 'age';
    record.goalIds = [];
    record.activeActivityId = null;
    staged.goals = staged.goals.filter((goal) => !victimGoalIds.has(goal.goalId));
    expectValid(staged);
    expect(rejectedCode(sendSelection(staged, victim))).toBe('CHARACTER_UNAVAILABLE');

    const target = otherLiving(state, actorOf(state));
    const badCommands: Record<string, unknown>[] = [
      { kind: 'select_start_character', commandId: 'm9-bad-1', actorId: 'player', characterId: target, extra: true },
      { kind: 'select_start_character', commandId: 'm9-bad-2', actorId: actorOf(state), characterId: target },
      { kind: 'select_start_character', commandId: 'm9-bad-3', actorId: 'player' },
      { kind: 'select_start_character', commandId: 'm9-bad-4', actorId: 'player', characterId: target, expectedRevision: 0 },
      { kind: 'select_start_character', commandId: 'm9-bad-5', actorId: 'player', characterId: '' },
    ];
    for (const command of badCommands) {
      expect(rejectedCode(sendRaw(state, command)), JSON.stringify(command)).toBe('INVALID_COMMAND');
    }
    expect(selectionEvents(state)).toHaveLength(0);
  });

  it('binds selection to the current-month archive and stays closed for migrated/branch-like worlds', () => {
    const state = buildM9World('m9-select-archive');
    const target = otherLiving(state, actorOf(state));
    expect(rejectedCode(sendSelection(state, target, { archive: nextArchive(state) }))).toBe('BUDGET_HISTORY_INCOMPLETE');
    const badLedger = structuredClone(currentArchive(state));
    (badLedger.budget as { retainedLedgerSuffixCount: number }).retainedLedgerSuffixCount += 1;
    expect(rejectedCode(sendSelection(state, target, { archive: badLedger }))).toBe('BUDGET_HISTORY_INCOMPLETE');
    const badRevision = structuredClone(currentArchive(state));
    (badRevision as { headRevision: number }).headRevision += 1;
    expect(rejectedCode(sendSelection(state, target, { archive: badRevision }))).toBe('BUDGET_HISTORY_INCOMPLETE');

    const migrated = buildM9World('m9-select-migrated', { origin: `migrated:${'a'.repeat(64)}` });
    expectValid(migrated);
    const migratedOutcome = sendSelection(migrated, otherLiving(migrated, actorOf(migrated)));
    expect(rejectedCode(migratedOutcome)).toBe('HISTORICAL_SELECTION_CLOSED');
    expect(migratedOutcome.state).toBe(migrated);

    const base = buildM9World('m9-select-branch');
    const twoMonths = applied(send(base, 'advance', { months: 2, interruptionPolicy: 'none' }));
    const branchCopy = structuredClone(twoMonths.state);
    expectValid(branchCopy);
    const branchOutcome = sendSelection(branchCopy, otherLiving(branchCopy, actorOf(branchCopy)));
    expect(rejectedCode(branchOutcome)).toBe('HISTORICAL_SELECTION_CLOSED');
    expect(branchOutcome.state).toBe(branchCopy);
  });
});

describe('M9 engine regression of the nine frozen M7 command kinds (design §8.1, M9-T-08)', () => {
  it('keeps advance and create_birth semantics identical to M8 with v9-formatted events', () => {
    const state = buildM9World('m9-cmd-regress-advance');
    const advanced = applied(send(state, 'advance', { months: 1, interruptionPolicy: 'none' }));
    expect(advanced.state.clock.monthIndex).toBe(1);
    expect(advanced.state.revision).toBe(state.revision + 1);
    expect(advanced.events.length).toBeGreaterThan(0);
    expect(advanced.events.every((event) => view(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
    expectValid(advanced.state);

    const template = REGISTRY.m1Content()!.characterTemplates[0]!;
    const actor = actorOf(advanced.state);
    const childCount = advanced.state.characters.length;
    const born = applied(send(advanced.state, 'create_birth', {
      templateId: template.templateId,
      locationId: template.initialLocationIds[0]!,
      biologicalParentIds: [actor],
      socialParentIds: [],
    }, { commandId: 'm9-cmd-birth-1' }));
    expect(born.events.map((event) => event.type)).toEqual([
      'character_born', 'parentage_established', 'character_initialized',
    ]);
    expect(born.events.every((event) => view(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
    expect(born.events.every((event) => view(event).budgetClass === 'public_command')).toBe(true);
    expect(born.state.characters).toHaveLength(childCount + 1);
    expect(born.state.revision).toBe(advanced.state.revision + 1);
    expectValid(born.state);
  });

  it('applies explore_ruin and keeps the remaining M7 commands on their frozen rejection codes', () => {
    const base = buildM9World('m9-cmd-regress');
    const actor = actorOf(base);
    const homeRuin = [...base.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
    const staged = structuredClone(base);
    staged.characters.find((character) => character.characterId === actor)!.locationId = homeRuin.provinceId;
    expectValid(staged);
    const explored = applied(send(staged, 'explore_ruin', {
      actingCharacterId: actor, ruinId: homeRuin.ruinId, approach: 'cautious',
    }));
    expect(explored.events.length).toBeGreaterThanOrEqual(1);
    expect(explored.events.every((event) => view(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
    expectValid(explored.state);

    expect(rejectedCode(send(base, 'confront_creature', {
      actingCharacterId: actor, creatureId: 'creature_unknown', approach: 'drive_off',
    }))).toBe('CREATURE_NOT_FOUND');
    expect(rejectedCode(send(base, 'offer_pact', {
      actingCharacterId: actor,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: 'ruin_unknown' },
      settlementId: 'shinobi-m3:settlement-s1',
    }))).toBe('PATRON_UNAVAILABLE');
    expect(rejectedCode(send(base, 'break_pact', {
      actingCharacterId: actor, pactId: 'pact_missing',
    }))).toBe('PACT_NOT_FOUND');
    expect(rejectedCode(send(base, 'transfer_artifact', {
      actingCharacterId: actor, artifactId: 'artifact_missing', recipientCharacterId: otherLiving(base, actor),
    }))).toBe('ARTIFACT_NOT_FOUND');
    expect(rejectedCode(send(base, 'enter_realm', {
      actingCharacterId: actor, realmId: 'realm_missing',
    }))).toBe('REALM_NOT_FOUND');
    expect(rejectedCode(send(base, 'leave_realm', {
      actingCharacterId: actor, realmId: 'realm_missing',
    }))).toBe('REALM_NOT_FOUND');
  });
});
