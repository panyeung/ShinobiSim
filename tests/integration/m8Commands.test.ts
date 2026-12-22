import { describe, expect, it } from 'vitest';

import {
  executeM8Command,
  type M8ArchiveBudgetContext,
  type M8CommandOutcome,
} from '../../src/simulation/core/m8Engine';
import { M8_COMMAND_KINDS, M8_ONLY_REJECTION_CODES } from '../../src/simulation/core/m8Commands';
import { M7_COMMAND_KINDS } from '../../src/simulation/core/m7Commands';
import {
  M8_CONTENT_HASH,
  M8_CONTENT_MANIFEST,
  createM8ContentRegistry,
} from '../../src/simulation/core/m8Content';
import { createM8WorldStateSchema, hashM8WorldState } from '../../src/simulation/core/m8State';
import { createM8World, upgradeM7StateToM8 } from '../../src/simulation/core/m8WorldCreation';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { M6_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m6Types';
import {
  M8_EVENT_FORMAT_VERSION,
  type M8ArchiveEvent,
  type M8WorldState,
} from '../../src/simulation/core/m8Types';
import type { M8BudgetClass, M8BudgetEmission, M8BudgetSource } from '../../src/simulation/core/m8Budget';

const REGISTRY = createM8ContentRegistry();
const SCHEMA = createM8WorldStateSchema();

function actorOf(state: M8WorldState): string {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error('M8 test world has no controlled character');
  return actor;
}

function contractFactsFor(state: M8WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function contractIdOf(event: M8ArchiveEvent): string | null {
  const participants = (event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [];
  const participant = participants.find((entry) => entry.kind === 'contract' && typeof entry.id === 'string');
  if (participant?.id) return participant.id;
  const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
  return typeof payload?.contractId === 'string' ? payload.contractId : null;
}

function settlementIdOf(event: M8ArchiveEvent): string | null {
  if (event.type !== 'settlement_month_settled') return null;
  const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
  return typeof payload?.settlementId === 'string' ? payload.settlementId : null;
}

function currentArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m8-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M8ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M8ArchiveEvent[]>();
  for (const event of current) {
    const fields = fieldsOf(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const group = groups.get(fields.commandExecutionId) ?? [];
    group.push(event);
    groups.set(fields.commandExecutionId, group);
  }
  const emissions: M8BudgetEmission[] = [];
  for (const event of current) {
    const fields = fieldsOf(event);
    if (!fields || !(M6_EVENT_BUDGET_CLASSES as readonly string[]).includes(fields.budgetClass)) continue;
    const { budgetClass, commandExecutionId } = fields;
    let source: M8BudgetSource;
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
    } else if (groups.get(commandExecutionId)?.some((entry) => entry.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    emissions.push({
      budgetClass: budgetClass as M8BudgetClass,
      source,
      commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
      settlementId: budgetClass === 'economy_monthly' ? settlementIdOf(event) : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M8ArchiveBudgetContext['contractFactsById'],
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

function nextArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M8ArchiveBudgetContext['contractFactsById'],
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

function freshWorld(seed: string): M8WorldState {
  const state = createM8World({ seed, registry: REGISTRY });
  expect(SCHEMA.safeParse(state).success).toBe(true);
  return state;
}

function expectValid(state: M8WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

let commandCounter = 0;
function sendRaw(
  state: M8WorldState,
  command: Record<string, unknown>,
  options: { readonly archive?: M8ArchiveBudgetContext } = {},
): M8CommandOutcome {
  const outcome = executeM8Command(state, command, options.archive ?? currentArchive(state));
  expectValid(outcome.state);
  if (outcome.result.status === 'rejected') {
    expect(outcome.state).toBe(state);
    expect(hashM8WorldState(outcome.state)).toBe(hashM8WorldState(state));
  }
  return outcome;
}

function send(
  state: M8WorldState,
  kind: string,
  payload: Record<string, unknown>,
  options: {
    readonly commandId?: string;
    readonly actorId?: string;
    readonly expectedRevision?: number;
    readonly archive?: M8ArchiveBudgetContext;
  } = {},
): M8CommandOutcome {
  const commandId = options.commandId ?? `m8-cmd-test-${(commandCounter += 1)}`;
  return sendRaw(state, {
    commandId,
    actorId: options.actorId ?? actorOf(state),
    expectedRevision: options.expectedRevision ?? state.revision,
    kind,
    payload,
  }, options);
}

function sendSelection(
  state: M8WorldState,
  characterId: string,
  options: { readonly commandId?: string; readonly archive?: M8ArchiveBudgetContext } = {},
): M8CommandOutcome {
  return sendRaw(state, {
    kind: 'select_start_character',
    commandId: options.commandId ?? `m8-select-test-${(commandCounter += 1)}`,
    actorId: 'player',
    characterId,
  }, options);
}

function rejectedCode(outcome: M8CommandOutcome): string {
  if (outcome.result.status !== 'rejected') throw new Error(`expected rejected, got ${outcome.result.status}`);
  return outcome.result.code;
}

function applied(outcome: M8CommandOutcome): { state: M8WorldState; events: M8ArchiveEvent[] } {
  if (outcome.result.status !== 'applied') {
    throw new Error(`expected applied, got ${outcome.result.status}: ${JSON.stringify(outcome.result)}`);
  }
  return { state: outcome.state, events: outcome.result.events };
}

function otherLiving(state: M8WorldState, exclude: string): string {
  const other = state.characters.find((character) => character.characterId !== exclude && character.status === 'living');
  if (other === undefined) throw new Error('fresh world needs two living characters');
  return other.characterId;
}

interface M8EventView {
  readonly id: string;
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly eventFormatVersion?: number;
  readonly budgetClass?: string;
  readonly commandExecutionId?: string | null;
  readonly visibility?: string;
  readonly participants?: readonly { readonly kind: string; readonly id: string }[];
  readonly causalRefs?: readonly string[];
  readonly payload: unknown;
}

function view(event: M8ArchiveEvent): M8EventView {
  return event as unknown as M8EventView;
}

function selectionEvents(state: M8WorldState): M8ArchiveEvent[] {
  return state.events.filter((event) => event.type === 'historical_start_selected');
}

describe('select_start_character matrix (M8-AC-02, design §5.2)', () => {
  it('applies at month 0 for a new world: one event, controlled character switched, revision +1', () => {
    const state = freshWorld('m8-select-apply');
    const before = hashM8WorldState(state);
    const previous = actorOf(state);
    const next = otherLiving(state, previous);
    const commandId = 'm8-select-apply-1';
    const outcome = sendSelection(state, next, { commandId });
    const { state: after, events } = applied(outcome);

    expect(after.politics.controlledCharacterId).toBe(next);
    expect(after.revision).toBe(state.revision + 1);
    expect(hashM8WorldState(after)).not.toBe(before);
    expect(events).toHaveLength(1);
    const event = view(events[0]!);
    expect(event.type).toBe('historical_start_selected');
    expect(event.eventFormatVersion).toBe(M8_EVENT_FORMAT_VERSION);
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
    const logEntry = after.commandLog.find((entry) => entry.commandId === commandId);
    expect(logEntry).toMatchObject({ commandId, revisionAfter: after.revision, monthsAdvanced: 0 });
    expect(after.commandLog.at(-1)?.commandId).toBe(commandId);
    expectValid(after);
  });

  it('supports selecting the current controlled character and observer starts without a previous id', () => {
    const state = freshWorld('m8-select-same');
    const controlled = actorOf(state);
    const same = applied(sendSelection(state, controlled, { commandId: 'm8-select-same-1' }));
    expect(same.state.politics.controlledCharacterId).toBe(controlled);
    const sameEvent = view(same.events[0]!);
    expect(sameEvent.participants).toEqual([{ kind: 'character', id: controlled }]);
    expect(sameEvent.payload).toEqual({
      previousCharacterId: controlled, nextCharacterId: controlled, prehistoryMonths: 0,
    });
    expectValid(same.state);

    // Observer mode (no controlled character, e.g. after a prehistory extinction):
    // selection is allowed and records previousCharacterId: null.
    const observer = structuredClone(state);
    observer.politics.controlledCharacterId = null;
    expectValid(observer);
    const target = otherLiving(observer, controlled);
    const picked = applied(sendSelection(observer, target, { commandId: 'm8-select-observer-1' }));
    expect(picked.state.politics.controlledCharacterId).toBe(target);
    expect(view(picked.events[0]!).payload).toEqual({
      previousCharacterId: null, nextCharacterId: target, prehistoryMonths: 0,
    });
    expect(view(picked.events[0]!).participants).toEqual([{ kind: 'character', id: target }]);
    expectValid(picked.state);
  });

  it('rejects a second selection in the start month without touching state or emitting events', () => {
    const state = freshWorld('m8-select-second');
    const previous = actorOf(state);
    const firstTarget = otherLiving(state, previous);
    const first = applied(sendSelection(state, firstTarget, { commandId: 'm8-select-second-1' }));

    const beforeHash = hashM8WorldState(first.state);
    const beforeEvents = first.state.events.length;
    const second = sendSelection(first.state, previous, { commandId: 'm8-select-second-2' });
    expect(rejectedCode(second)).toBe('HISTORICAL_SELECTION_CLOSED');
    expect(second.state).toBe(first.state);
    expect(hashM8WorldState(second.state)).toBe(beforeHash);
    expect(second.state.events).toHaveLength(beforeEvents);
    expect(selectionEvents(second.state)).toHaveLength(1);
    expect(second.state.politics.controlledCharacterId).toBe(firstTarget);
  });

  it('closes the window after any month advance even when no selection happened', () => {
    const state = freshWorld('m8-select-after-advance');
    const target = otherLiving(state, actorOf(state));
    const advanced = applied(send(state, 'advance', { months: 1, interruptionPolicy: 'none' }));
    expect(advanced.state.clock.monthIndex).toBe(1);
    expect(selectionEvents(advanced.state)).toHaveLength(0);

    const late = sendSelection(advanced.state, target);
    expect(rejectedCode(late)).toBe('HISTORICAL_SELECTION_CLOSED');
    expect(late.state).toBe(advanced.state);
    expect(selectionEvents(late.state)).toHaveLength(0);
  });

  it('maps missing and deceased targets to CHARACTER_UNAVAILABLE', () => {
    const state = freshWorld('m8-select-unavailable');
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
    const dead = sendSelection(staged, victim);
    expect(rejectedCode(dead)).toBe('CHARACTER_UNAVAILABLE');
    expect(dead.state).toBe(staged);
    expect(staged.politics.controlledCharacterId).toBe(actorOf(state));
  });

  it('rejects strict-payload violations with INVALID_COMMAND', () => {
    const state = freshWorld('m8-select-invalid');
    const target = otherLiving(state, actorOf(state));
    const badCommands: Record<string, unknown>[] = [
      { kind: 'select_start_character', commandId: 'm8-bad-1', actorId: 'player', characterId: target, extra: true },
      { kind: 'select_start_character', commandId: 'm8-bad-2', actorId: actorOf(state), characterId: target },
      { kind: 'select_start_character', commandId: 'm8-bad-3', actorId: 'player' },
      { kind: 'select_start_character', commandId: 'm8-bad-4', actorId: 'player', characterId: target, expectedRevision: 0 },
      { kind: 'select_start_character', commandId: 'm8-bad-5', actorId: 'player', characterId: '' },
      { kind: 'select_other_character', commandId: 'm8-bad-6', actorId: 'player', characterId: target },
    ];
    for (const command of badCommands) {
      const outcome = sendRaw(state, command);
      expect(rejectedCode(outcome), JSON.stringify(command)).toBe('INVALID_COMMAND');
    }
    expect(selectionEvents(state)).toHaveLength(0);
  });

  it('is idempotent for duplicate command ids, refuses payload reuse and does not consume rejected ids', () => {
    const state = freshWorld('m8-select-dup');
    const previous = actorOf(state);
    const target = otherLiving(state, previous);
    const first = applied(sendSelection(state, target, { commandId: 'm8-select-dup-1' }));

    const replay = sendSelection(first.state, target, { commandId: 'm8-select-dup-1' });
    expect(replay.result.status).toBe('duplicate');
    expect(replay.state).toBe(first.state);
    if (replay.result.status === 'duplicate') expect(replay.result.duplicate).toBe(true);

    const reuse = sendSelection(first.state, previous, { commandId: 'm8-select-dup-1' });
    expect(rejectedCode(reuse)).toBe('COMMAND_ID_REUSED');
    expect(reuse.state).toBe(first.state);

    const rejected = sendSelection(state, 'character_missing', { commandId: 'm8-select-retry-1' });
    expect(rejectedCode(rejected)).toBe('CHARACTER_UNAVAILABLE');
    const retried = applied(sendSelection(state, target, { commandId: 'm8-select-retry-1' }));
    expect(retried.state.politics.controlledCharacterId).toBe(target);
    expect(retried.state.commandLog.some((entry) => entry.commandId === 'm8-select-retry-1')).toBe(true);
  });

  it('binds the selection to the current-month archive budget context', () => {
    const state = freshWorld('m8-select-archive');
    const target = otherLiving(state, actorOf(state));
    expect(rejectedCode(sendSelection(state, target, { archive: nextArchive(state) }))).toBe('BUDGET_HISTORY_INCOMPLETE');
    const badLedger = structuredClone(currentArchive(state));
    (badLedger.budget as { retainedLedgerSuffixCount: number }).retainedLedgerSuffixCount += 1;
    expect(rejectedCode(sendSelection(state, target, { archive: badLedger }))).toBe('BUDGET_HISTORY_INCOMPLETE');
    const badRevision = structuredClone(currentArchive(state));
    (badRevision as { headRevision: number }).headRevision += 1;
    expect(rejectedCode(sendSelection(state, target, { archive: badRevision }))).toBe('BUDGET_HISTORY_INCOMPLETE');
  });

  it('keeps migrated worlds and branch-like copies permanently closed', () => {
    const migrated = upgradeM7StateToM8(
      createM7World({ seed: 'm8-select-migrated', registry: REGISTRY }),
      { registry: REGISTRY, origin: 'migrated' },
    );
    expectValid(migrated);
    expect(migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/u);
    expect(migrated.content.hash).toBe(M8_CONTENT_HASH);
    expect(migrated.content).toEqual(M8_CONTENT_MANIFEST);
    const migratedTarget = otherLiving(migrated, actorOf(migrated));
    const migratedOutcome = sendSelection(migrated, migratedTarget);
    expect(rejectedCode(migratedOutcome)).toBe('HISTORICAL_SELECTION_CLOSED');
    expect(migratedOutcome.state).toBe(migrated);

    // A branch copies the branch head state (same origin 'new', same worldId):
    // once the head is past month 0 the selection window is gone for the copy.
    const base = freshWorld('m8-select-branch');
    const twoMonths = applied(send(base, 'advance', { months: 2, interruptionPolicy: 'none' }));
    const branchCopy = structuredClone(twoMonths.state);
    expectValid(branchCopy);
    expect(branchCopy.origin).toBe('new');
    const branchOutcome = sendSelection(branchCopy, otherLiving(branchCopy, actorOf(branchCopy)));
    expect(rejectedCode(branchOutcome)).toBe('HISTORICAL_SELECTION_CLOSED');
    expect(branchOutcome.state).toBe(branchCopy);
  });
});

describe('M8 engine regression of the nine frozen M7 command kinds (design §9.1)', () => {
  it('keeps advance and create_birth semantics identical to M7', () => {
    const state = freshWorld('m8-cmd-regress-advance');
    const advanced = applied(send(state, 'advance', { months: 1, interruptionPolicy: 'none' }));
    expect(advanced.state.clock.monthIndex).toBe(1);
    expect(advanced.state.revision).toBe(state.revision + 1);
    expect(advanced.events.every((event) => view(event).eventFormatVersion === M8_EVENT_FORMAT_VERSION)).toBe(true);
    expectValid(advanced.state);

    const template = REGISTRY.m1Content()!.characterTemplates[0]!;
    const actor = actorOf(advanced.state);
    const childCount = advanced.state.characters.length;
    const born = applied(send(advanced.state, 'create_birth', {
      templateId: template.templateId,
      locationId: template.initialLocationIds[0]!,
      biologicalParentIds: [actor],
      socialParentIds: [],
    }, { commandId: 'm8-cmd-birth-1' }));
    expect(born.events.map((event) => event.type)).toEqual([
      'character_born', 'parentage_established', 'character_initialized',
    ]);
    expect(born.events.every((event) => view(event).eventFormatVersion === M8_EVENT_FORMAT_VERSION)).toBe(true);
    expect(born.events.every((event) => view(event).budgetClass === 'public_command')).toBe(true);
    expect(born.state.characters).toHaveLength(childCount + 1);
    expect(born.state.revision).toBe(advanced.state.revision + 1);
    expectValid(born.state);
  });

  it('applies explore_ruin and keeps the remaining M7 commands on their M7 rejection codes', () => {
    const base = freshWorld('m8-cmd-regress');
    const actor = actorOf(base);
    const homeRuin = [...base.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
    const staged = structuredClone(base);
    staged.characters.find((character) => character.characterId === actor)!.locationId = homeRuin.provinceId;
    expectValid(staged);
    const explored = applied(send(staged, 'explore_ruin', {
      actingCharacterId: actor, ruinId: homeRuin.ruinId, approach: 'cautious',
    }));
    expect(explored.events.length).toBeGreaterThanOrEqual(1);
    expect(explored.events.every((event) => view(event).eventFormatVersion === M8_EVENT_FORMAT_VERSION)).toBe(true);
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
    expect(rejectedCode(send(base, 'set_focus', { characterId: actor }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(send(base, 'start_combat', {
      opponentCharacterId: otherLiving(base, actor), approach: 'duel',
    }))).toBe('INVALID_COMMAND');
  });

  it('keeps the M8-only rejection codes in the closed table', () => {
    expect(M8_ONLY_REJECTION_CODES).toEqual(['HISTORICAL_SELECTION_CLOSED', 'CHARACTER_UNAVAILABLE']);
    // M8_COMMAND_KINDS widens the frozen M7 catalog by exactly the one new command;
    // the engine executes the nine M7 public kinds + select_start_character.
    expect(M8_COMMAND_KINDS).toHaveLength(M7_COMMAND_KINDS.length + 1);
    expect(M8_COMMAND_KINDS).toContain('select_start_character');
  });
});
