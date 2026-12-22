import { describe, expect, it } from 'vitest';

import {
  advanceM5Month,
  executeM5Command,
  type M5ArchiveBudgetContext,
} from '../../src/simulation/core/m5Engine';
import {
  M5_OFFICE_PROVINCE_BY_ID,
  createM5WorldStateSchema,
  hashM5WorldState,
} from '../../src/simulation/core/m5State';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { createM5ContentRegistry, m5Content } from '../../src/simulation/core/m5Content';
import { m5CommandResultSchema, type M5CommandResult } from '../../src/simulation/core/m5Commands';
import {
  checkM5EventBudget,
  type M5BudgetClass,
  type M5BudgetEmission,
  type M5BudgetSource,
} from '../../src/simulation/core/m5Budget';
import {
  M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';

const REGISTRY = createM5ContentRegistry();
const M5 = m5Content(REGISTRY);
const SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const HIDDEN_LEAF = 'shinobi-m1:location-hidden-leaf';
const RIVER_CROSSING = 'shinobi-m1:location-river-crossing';
const ARENA_P1 = 'shinobi-m4:arena-p1';
const BASIC_M5_TECHNIQUE = 'shinobi-m5:technique-01';
const BIRTH_TEMPLATE = 'shinobi-m5:character-01';
const BIRTH_LOCATION = M5.characterTemplate(BIRTH_TEMPLATE).initialLocationIds[0]!;

function assertValid(state: M5WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function contractFactsFor(state: M5WorldState): NonNullable<M5ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M5ArchiveBudgetContext['contractFactsById']>;
}

function eventBudgetFields(event: M5ArchiveEvent): { budgetClass: M5BudgetClass; commandExecutionId: string | null } | null {
  const candidate = event as {
    readonly budgetClass?: M5BudgetClass;
    readonly commandExecutionId?: string | null;
    readonly eventFormatVersion?: number;
  };
  if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined) return null;
  return { budgetClass: candidate.budgetClass, commandExecutionId: candidate.commandExecutionId };
}

function groupSourceFor(
  budgetClass: M5BudgetClass,
  groupEvents: readonly M5ArchiveEvent[],
): M5BudgetSource {
  if (groupEvents.some((event) => event.type === 'combat_encounter_started')) return 'combat_command';
  if (budgetClass === 'player_action') return 'player_action_command';
  if (budgetClass === 'sandbox') return 'sandbox_command';
  if (budgetClass === 'captivity') return 'captivity_command';
  return 'ordinary_command';
}

function currentArchive(state: M5WorldState): M5ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m5-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M5ArchiveEvent[]>();
  for (const event of current) {
    const fields = eventBudgetFields(event);
    if (!fields || fields.commandExecutionId === null) continue;
    const list = groups.get(fields.commandExecutionId) ?? [];
    list.push(event);
    groups.set(fields.commandExecutionId, list);
  }
  const emissions: M5BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of current) {
    const fields = eventBudgetFields(event);
    if (!fields) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = fields;
    let source: M5BudgetSource;
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization' ? 'initialization' : budgetClass === 'migration' ? 'migration' : 'ordinary_command';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else {
      source = groupSourceFor(budgetClass, groups.get(commandExecutionId) ?? []);
    }
    const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
    const contractId = budgetClass === 'contract_monthly'
      ? (typeof payload.contractId === 'string'
        ? payload.contractId
        : (event as { participants?: readonly { kind: string; id: string }[] }).participants?.find((participant) => participant.kind === 'contract')?.id ?? null)
      : null;
    const settlementId = budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
      ? String(payload.settlementId)
      : null;
    emissions.push({ budgetClass, source, commandExecutionId, contractId, settlementId });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M5WorldState): M5ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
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

function send(
  state: M5WorldState,
  kind: string,
  payload: Record<string, unknown>,
  commandId: string,
  options: { readonly actorId?: string; readonly expectedRevision?: number } = {},
): { result: M5CommandResult; state: M5WorldState } {
  const command = {
    commandId,
    actorId: options.actorId ?? state.politics.controlledCharacterId!,
    expectedRevision: options.expectedRevision ?? state.revision,
    kind,
    payload,
  };
  const outcome = executeM5Command(state, command, currentArchive(state));
  m5CommandResultSchema.parse(outcome.result);
  if (outcome.result.status === 'rejected') {
    if (outcome.state !== state || hashM5WorldState(outcome.state) !== hashM5WorldState(state)) {
      throw new Error(`Rejected command ${kind} mutated the world`);
    }
  }
  return outcome;
}

function appliedEvents(result: M5CommandResult): M5ArchiveEvent[] {
  if (result.status !== 'applied' && result.status !== 'interrupted') throw new Error(`expected committed result, got ${result.status}`);
  return result.events as unknown as M5ArchiveEvent[];
}

function advance(state: M5WorldState, interruptionPolicy: 'none' | 'important-events' = 'none'): M5WorldState {
  const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy });
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code} · ${outcome.result.message}`
      : outcome.result.pauseReason;
    throw new Error(`month ${outcome.result.monthIndex} did not apply: ${detail}`);
  }
  assertValid(outcome.state);
  return outcome.state;
}

function freshWorld(seed: string): M5WorldState {
  return createM5World({ seed, registry: REGISTRY });
}

function CharacterId(state: M5WorldState, templateId: string): string {
  return deriveStableId('character', `${state.worldId}|${templateId}`);
}

function setLifeStreamRoll(state: M5WorldState, characterId: string, predicate: (roll: number) => boolean): void {
  const limit = 2 ** 53;
  const cutoff = limit - (limit % 10_000);
  let encoded: string | null = null;
  for (let candidate = 1n; candidate < 2_000_000n; candidate += 1n) {
    const next = splitmix64Next(candidate);
    const value = Number(next.value >> 11n);
    if (value >= cutoff) continue;
    if (predicate(value % 10_000)) {
      encoded = candidate.toString(16).padStart(16, '0');
      break;
    }
  }
  if (encoded === null) throw new Error(`no RNG state found for ${characterId}`);
  state.rng = rngSnapshotSchema.parse({
    ...state.rng,
    streams: { ...state.rng.streams, [`character.life.${characterId}`]: encoded },
  });
}

/** Forces a monthly mortality roll under 50 for dying ids and 9000+ for everyone else. */
function forceMortality(state: M5WorldState, dyingCharacterIds: readonly string[]): void {
  const dying = new Set(dyingCharacterIds);
  for (const character of state.characters) {
    setLifeStreamRoll(
      state,
      character.characterId,
      dying.has(character.characterId) ? (roll) => roll < 50 : (roll) => roll >= 9_000,
    );
  }
}

/**
 * Fast-forwards the calendar without simulating skipped months. Mirrors the
 * frozen M4 engine death fixture: clock/tickCount, character ages, the ledger
 * checkpoint boundary and the current-month counters are rebased consistently;
 * retained history is untouched because no event is dated to the skipped months.
 */
function fastForwardToMonth(state: M5WorldState, monthIndex: number): M5WorldState {
  const next = structuredClone(state);
  next.clock.monthIndex = monthIndex;
  next.tickCount = monthIndex;
  for (const character of next.characters) character.ageMonths = monthIndex - character.birthMonthIndex;
  next.economy.ledger = [];
  next.economy.ledgerSequence = 0;
  next.economy.ledgerCheckpoint = {
    throughMonthIndex: monthIndex >= 2 ? monthIndex - 2 : null,
    throughSequence: 0,
    balancesByAccountId: Object.fromEntries(next.economy.accounts.map((account) => [account.accountId, account.balance])),
  };
  next.currentMonthEventCount = 0;
  next.currentMonthBirthCount = 0;
  next.currentMonthCommandExecutionIds = [];
  next.currentMonthCombatEncounterCount = 0;
  assertValid(next);
  return next;
}

function birthPayload(biologicalParentIds: readonly string[] = [], socialParentIds: readonly string[] = []) {
  return {
    templateId: BIRTH_TEMPLATE,
    locationId: BIRTH_LOCATION,
    biologicalParentIds: [...biologicalParentIds],
    socialParentIds: [...socialParentIds],
  };
}

function stageTeaching(state: M5WorldState): { state: M5WorldState; teacherId: string; learnerId: string } {
  const next = structuredClone(state);
  const teacherId = next.politics.controlledCharacterId!;
  const teacher = next.characters.find((character) => character.characterId === teacherId)!;
  teacher.skills.taijutsu = { xp: 150 };
  const teacherGoal = next.goals.find((goal) =>
    goal.actorId === teacherId && goal.kind === 'improve_skill' && goal.targetId === 'taijutsu' && goal.status === 'open')!;
  if (teacherGoal.kind === 'improve_skill') {
    teacherGoal.progress = Math.min(teacherGoal.targetXP, 150 - teacherGoal.cycleStartXp);
  }
  const learner = next.characters.find((character) =>
    character.status === 'living'
    && character.characterId !== teacherId
    && character.locationId === teacher.locationId
    && character.skills.taijutsu !== undefined
    && character.activeActivityId === null);
  if (!learner) throw new Error('no co-located taijutsu learner');
  assertValid(next);
  return { state: next, teacherId, learnerId: learner.characterId };
}

function stageCombat(state: M5WorldState): { state: M5WorldState; allyId: string; opponentId: string } {
  const next = structuredClone(state);
  const allyId = next.politics.controlledCharacterId!;
  const opponent = next.characters
    .filter((character) => character.status === 'living' && character.characterId !== allyId)
    .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
  for (const character of next.characters) {
    if (character.characterId === allyId || character.characterId === opponent.characterId) {
      character.locationId = HIDDEN_LEAF;
      character.activeActivityId = null;
    }
  }
  next.activities = next.activities.filter((activity) => activity.actorId !== allyId && activity.actorId !== opponent.characterId);
  for (const characterId of [allyId, opponent.characterId]) {
    const health = next.healthByCharacterId[characterId]!;
    health.vitality = 1_000;
    health.energy = 1_000;
    health.injuries = [];
    health.captivity = null;
    health.lastEscapeAttemptMonthIndex = null;
    health.lastCaptivityExitMonthIndex = null;
  }
  assertValid(next);
  return { state: next, allyId, opponentId: opponent.characterId };
}

function combatPayload(allyId: string, opponentId: string, interruptionPolicy: 'none' | 'important-events' = 'none') {
  return {
    arenaId: ARENA_P1,
    mode: 'hostile',
    objective: { kind: 'defeat' },
    allyIds: [allyId],
    opponentIds: [opponentId],
    ordersByCharacterId: {
      [allyId]: [
        { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_M5_TECHNIQUE },
        { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
      ],
    },
    interruptionPolicy,
  };
}

function accountId(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

/**
 * Stages a valid open contract offer issued by another living character: the
 * controlled character creates the funded offer through the real command, then
 * the issuer attribution is moved to an NPC because a public command can only
 * be issued or accepted by the currently controlled character.
 */
function stageOpenOffer(
  state: M5WorldState,
  targetProvinceId: string,
  deadlineMonthIndex: number,
  tag: string,
): { readonly state: M5WorldState; readonly contractId: string; readonly offererId: string } {
  const created = send(state, 'create_contract', {
    actingCharacterId: state.politics.controlledCharacterId!,
    issuerAccountId: accountId('shinobi-m3:settlement-s1', 'shinobi-m3:resource-currency'),
    objective: { kind: 'reach_province', targetProvinceId },
    deadlineMonthIndex,
    rewardResourceId: 'shinobi-m3:resource-currency',
    rewardQuantity: 1,
  }, `cmd-offer-create-${tag}`);
  if (created.result.status !== 'applied') throw new Error(`offer creation rejected: ${created.result.status}`);
  const createdEvent = appliedEvents(created.result).find((event) => event.type === 'contract_created') as unknown as {
    payload: { readonly contractId: string };
  };
  const createdContractId = createdEvent.payload.contractId;
  const next = structuredClone(created.state);
  const offerer = next.characters
    .filter((character) => character.status === 'living' && character.characterId !== next.politics.controlledCharacterId)
    .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
  const contract = next.contracts.find((candidate) => candidate.contractId === createdContractId)!;
  const oldIssuer = contract.issuerCharacterId;
  (contract as { issuerCharacterId: string }).issuerCharacterId = offerer.characterId;
  const event = next.events.find((candidate) => candidate.type === 'contract_created'
    && (candidate as unknown as { payload: { contractId?: string } }).payload.contractId === createdContractId)! as unknown as {
    payload: { issuerCharacterId: string };
    participants: { kind: string; id: string }[];
  };
  event.payload.issuerCharacterId = offerer.characterId;
  const rebuilt = event.participants
    .map((participant) => participant.kind === 'character' && participant.id === oldIssuer
      ? { ...participant, id: offerer.characterId }
      : participant)
    .sort((left, right) => compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id))
    .filter((participant, index, list) => index === 0
      || participant.kind !== list[index - 1]!.kind || participant.id !== list[index - 1]!.id);
  event.participants = rebuilt;
  assertValid(next);
  return { state: next, contractId: contract.contractId, offererId: offerer.characterId };
}

describe('M5 engine envelope semantics', () => {
  it('dispatches the public advance command with replay, duplicate, revision and rejection semantics', () => {
    let state = freshWorld('m5-advance-command');
    const actorId = state.politics.controlledCharacterId!;
    const command = {
      commandId: 'cmd-m5-advance-1',
      actorId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 2, interruptionPolicy: 'none' },
    };
    const applied = executeM5Command(state, command, currentArchive(state));
    m5CommandResultSchema.parse(applied.result);
    expect(applied.result.status).toBe('applied');
    assertValid(applied.state);
    expect(applied.state.clock.monthIndex).toBe(2);
    expect(applied.state.revision).toBe(state.revision + 2);
    const events = appliedEvents(applied.result);
    expect(events.filter((event) => event.type === 'month_advanced').map((event) => event.monthIndex))
      .toEqual([1, 2]);
    expect(events.filter((event) => event.type === 'settlement_month_settled')).toHaveLength(12);
    expect(events.every((event) => (event as unknown as { eventFormatVersion?: number }).eventFormatVersion === 5)).toBe(true);
    state = applied.state;

    const retry = executeM5Command(state, command, currentArchive(state));
    m5CommandResultSchema.parse(retry.result);
    expect(retry.result).toMatchObject({ status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true });
    expect(retry.state).toBe(state);

    const stale = executeM5Command(state, {
      ...command, commandId: 'cmd-m5-advance-stale', expectedRevision: state.revision - 1,
    }, currentArchive(state));
    expect(stale.result).toMatchObject({ status: 'rejected', code: 'STALE_REVISION' });
    expect(stale.state).toBe(state);
    const reused = executeM5Command(state, {
      ...command, payload: { months: 1, interruptionPolicy: 'none' },
    }, currentArchive(state));
    expect(reused.result).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED' });
    expect(reused.state).toBe(state);
    expect(send(state, 'advance', { months: 0, interruptionPolicy: 'none' }, 'cmd-m5-advance-zero').result)
      .toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    expect(send(state, 'advance', { months: 601, interruptionPolicy: 'none' }, 'cmd-m5-advance-big').result)
      .toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });

    // Command-level important-events interruption returns the death event id.
    const interruptBase = freshWorld('m5-advance-command-interrupt');
    const controlledId = interruptBase.politics.controlledCharacterId!;
    const sandbox = send(interruptBase, 'set_sandbox_settings', {
      actingCharacterId: controlledId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-advance-interrupt-sandbox');
    expect(sandbox.result.status).toBe('applied');
    forceMortality(sandbox.state, [controlledId]);
    const interrupted = executeM5Command(sandbox.state, {
      commandId: 'cmd-m5-advance-interrupt',
      actorId: controlledId,
      expectedRevision: sandbox.state.revision,
      kind: 'advance',
      payload: { months: 3, interruptionPolicy: 'important-events' },
    }, currentArchive(sandbox.state));
    m5CommandResultSchema.parse(interrupted.result);
    expect(interrupted.result).toMatchObject({ status: 'interrupted', pauseReason: 'CONTROLLED_CHARACTER_DIED' });
    if (interrupted.result.status !== 'interrupted') throw new Error('expected interrupted');
    const interruptResult = interrupted.result;
    const interruptEvents = appliedEvents(interruptResult);
    const named = interruptEvents.find((event) => event.id === interruptResult.eventId);
    expect(named?.type).toBe('character_died');
    expect((named?.payload as { characterId: string }).characterId).toBe(controlledId);
    // The interruption stops the 3-month request after the first month.
    expect(interrupted.result.events.some((event) => event.monthIndex === 2)).toBe(false);
    assertValid(interrupted.state);
  });

  it('rejects malformed commands without mutating the state', () => {
    const state = freshWorld('m5-envelope-malformed');
    const hash = hashM5WorldState(state);
    const outcome = executeM5Command(state, {
      commandId: 'cmd-bad',
      actorId: state.politics.controlledCharacterId!,
      expectedRevision: state.revision,
      kind: 'start_training',
      payload: { actingCharacterId: state.politics.controlledCharacterId! },
    }, currentArchive(state));
    m5CommandResultSchema.parse(outcome.result);
    expect(outcome.result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    expect(outcome.state).toBe(state);
    expect(hashM5WorldState(state)).toBe(hash);
  });

  it('handles duplicate retries, stale revisions, reused ids and unauthorized actors atomically', () => {
    let state = freshWorld('m5-envelope-idempotency');
    const actorId = state.politics.controlledCharacterId!;
    const payload = { actingCharacterId: actorId, skillId: 'ninjutsu' };
    const command = {
      commandId: 'cmd-m5-train-1',
      actorId,
      expectedRevision: state.revision,
      kind: 'start_training',
      payload,
    };
    const applied = executeM5Command(state, command, currentArchive(state));
    m5CommandResultSchema.parse(applied.result);
    expect(applied.result.status).toBe('applied');
    assertValid(applied.state);
    state = applied.state;

    const retry = executeM5Command(state, command, currentArchive(state));
    expect(retry.result).toMatchObject({ status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true });
    expect(retry.state).toBe(state);

    const hashBeforeRejected = hashM5WorldState(state);
    const reused = executeM5Command(state, { ...command, payload: { ...payload, skillId: 'taijutsu' } }, currentArchive(state));
    expect(reused.result).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED' });
    expect(reused.state).toBe(state);
    expect(hashM5WorldState(state)).toBe(hashBeforeRejected);

    const stale = executeM5Command(state, {
      commandId: 'cmd-m5-train-stale', actorId, expectedRevision: state.revision - 1, kind: 'start_training', payload,
    }, currentArchive(state));
    expect(stale.result).toMatchObject({ status: 'rejected', code: 'STALE_REVISION' });
    expect(stale.state).toBe(state);

    const otherCharacter = state.characters
      .find((character) => character.status === 'living' && character.characterId !== actorId)!.characterId;
    const unauthorized = executeM5Command(state, {
      commandId: 'cmd-m5-train-unauthorized', actorId: otherCharacter, expectedRevision: state.revision,
      kind: 'set_sandbox_settings', payload: { actingCharacterId: otherCharacter, lifespanScaleBp: 2_500 },
    }, currentArchive(state));
    expect(unauthorized.result).toMatchObject({ status: 'rejected', code: 'UNAUTHORIZED_ACTOR' });
    expect(unauthorized.state).toBe(state);

    const mismatch = executeM5Command(state, {
      commandId: 'cmd-m5-train-mismatch', actorId, expectedRevision: state.revision,
      kind: 'set_sandbox_settings', payload: { actingCharacterId: otherCharacter, lifespanScaleBp: 2_500 },
    }, currentArchive(state));
    expect(mismatch.result).toMatchObject({ status: 'rejected', code: 'UNAUTHORIZED_ACTOR' });
    expect(mismatch.state).toBe(state);
    expect(hashM5WorldState(state)).toBe(hashBeforeRejected);
  });
});

describe('M5 player action commands', () => {
  it('starts training once and rejects unknown skills or a busy character', () => {
    let state = freshWorld('m5-training');
    const actorId = state.politics.controlledCharacterId!;
    const applied = send(state, 'start_training', { actingCharacterId: actorId, skillId: 'ninjutsu' }, 'cmd-train-1');
    expect(applied.result.status).toBe('applied');
    const events = appliedEvents(applied.result);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventFormatVersion: 5,
      type: 'training_started',
      budgetClass: 'player_action',
      commandExecutionId: 'cmd-train-1',
      payload: { characterId: actorId, skillId: 'ninjutsu' },
    });
    assertValid(applied.state);
    const character = applied.state.characters.find((item) => item.characterId === actorId)!;
    expect(character.activeActivityId).toEqual((events[0]!.payload as { activityId: string }).activityId);
    expect(applied.state.activities).toHaveLength(1);
    expect(applied.state.revision).toBe(state.revision + 1);
    state = applied.state;

    const busy = send(state, 'start_free_travel', { actingCharacterId: actorId, destinationProvinceId: RIVER_CROSSING }, 'cmd-travel-busy');
    expect(busy.result).toMatchObject({ status: 'rejected', code: 'CHARACTER_BUSY' });
    const staleFree = send(state, 'start_training', { actingCharacterId: actorId, skillId: 'ninjutsu' }, 'cmd-train-busy');
    expect(staleFree.result).toMatchObject({ status: 'rejected', code: 'CHARACTER_BUSY' });

    const other = freshWorld('m5-training-unknown');
    const otherActor = other.politics.controlledCharacterId!;
    const unknown = send(other, 'start_training', { actingCharacterId: otherActor, skillId: 'kyuubi' }, 'cmd-train-unknown');
    expect(unknown.result).toMatchObject({ status: 'rejected', code: 'UNKNOWN_SKILL' });
    expect(unknown.state).toBe(other);
  });

  it('starts unbound free travel with a goal when needed and rejects invalid destinations', () => {
    let state = freshWorld('m5-free-travel');
    const actorId = state.politics.controlledCharacterId!;
    const applied = send(state, 'start_free_travel', { actingCharacterId: actorId, destinationProvinceId: RIVER_CROSSING }, 'cmd-free-travel-1');
    expect(applied.result.status).toBe('applied');
    const events = appliedEvents(applied.result);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'free_travel_started',
      budgetClass: 'player_action',
      payload: { characterId: actorId, destinationProvinceId: RIVER_CROSSING },
    });
    assertValid(applied.state);
    const payload = events[0]!.payload as { activityId: string; goalId: string };
    const activity = applied.state.activities.find((item) => item.activityId === payload.activityId)!;
    expect(activity.kind).toBe('travel');
    expect(activity.targetId).toBe(RIVER_CROSSING);
    expect(applied.state.goals.find((goal) => goal.goalId === payload.goalId)).toMatchObject({
      kind: 'reach_location', targetId: RIVER_CROSSING, status: 'open',
    });
    state = applied.state;

    const otherState = freshWorld('m5-free-travel-reject');
    const otherActor = otherState.politics.controlledCharacterId!;
    expect(send(otherState, 'start_free_travel', {
      actingCharacterId: otherActor, destinationProvinceId: HIDDEN_LEAF,
    }, 'cmd-free-at').result).toMatchObject({ status: 'rejected', code: 'ALREADY_AT_DESTINATION' });
    expect(send(otherState, 'start_free_travel', {
      actingCharacterId: otherActor, destinationProvinceId: 'shinobi-m5:unknown',
    }, 'cmd-free-unknown').result).toMatchObject({ status: 'rejected', code: 'UNKNOWN_LOCATION' });
    expect(send(otherState, 'start_free_travel', {
      actingCharacterId: otherActor, destinationProvinceId: 'shinobi-m3:province-p4',
    }, 'cmd-free-p4').result).toMatchObject({ status: 'rejected', code: 'LOCATION_NOT_ALLOWED' });
    expect(state.revision).toBe(1);
  });

  it('avoids conflict only for living co-located characters and emits no operations', () => {
    const state = freshWorld('m5-avoid-conflict');
    const actorId = state.politics.controlledCharacterId!;
    const coLocated = state.characters
      .filter((character) => character.status === 'living' && character.characterId !== actorId && character.locationId === HIDDEN_LEAF)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
    const applied = send(state, 'avoid_conflict', {
      actingCharacterId: actorId, opponentCharacterId: coLocated.characterId,
    }, 'cmd-avoid-1');
    expect(applied.result.status).toBe('applied');
    const events = appliedEvents(applied.result);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'conflict_avoided',
      budgetClass: 'player_action',
      payload: { actingCharacterId: actorId, opponentCharacterId: coLocated.characterId, provinceId: HIDDEN_LEAF },
    });
    assertValid(applied.state);
    expect(applied.state.activities).toEqual([]);
    expect(applied.state.healthByCharacterId).toEqual(state.healthByCharacterId);
    expect(applied.state.characters).toEqual(state.characters);

    const far = state.characters.find((character) => character.status === 'living' && character.locationId !== HIDDEN_LEAF)!;
    expect(send(state, 'avoid_conflict', {
      actingCharacterId: actorId, opponentCharacterId: far.characterId,
    }, 'cmd-avoid-far').result).toMatchObject({ status: 'rejected', code: 'CHARACTERS_NOT_COLOCATED' });
    expect(send(state, 'avoid_conflict', {
      actingCharacterId: actorId, opponentCharacterId: 'character_missing',
    }, 'cmd-avoid-unknown').result).toMatchObject({ status: 'rejected', code: 'UNKNOWN_CHARACTER' });
    expect(send(state, 'avoid_conflict', {
      actingCharacterId: actorId, opponentCharacterId: actorId,
    }, 'cmd-avoid-self').result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
  });

  it('updates sandbox settings with exact range, unchanged and authority rejections', () => {
    let state = freshWorld('m5-sandbox-command');
    const actorId = state.politics.controlledCharacterId!;
    const applied = send(state, 'set_sandbox_settings', {
      actingCharacterId: actorId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-sandbox-1');
    expect(applied.result.status).toBe('applied');
    expect(applied.state.sandbox).toEqual({ settingsVersion: 1, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP });
    const events = appliedEvents(applied.result);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'sandbox_settings_changed',
      budgetClass: 'sandbox',
      payload: {
        actingCharacterId: actorId,
        before: { lifespanScaleBp: 10_000 },
        after: { lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP },
      },
    });
    assertValid(applied.state);
    state = applied.state;

    expect(send(state, 'set_sandbox_settings', {
      actingCharacterId: actorId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-sandbox-same').result).toMatchObject({ status: 'rejected', code: 'SANDBOX_SETTING_UNCHANGED' });
    expect(send(state, 'set_sandbox_settings', {
      actingCharacterId: actorId, lifespanScaleBp: 999,
    }, 'cmd-sandbox-low').result).toMatchObject({ status: 'rejected', code: 'SANDBOX_SETTING_OUT_OF_RANGE' });
    expect(send(state, 'set_sandbox_settings', {
      actingCharacterId: actorId, lifespanScaleBp: 10_001,
    }, 'cmd-sandbox-high').result).toMatchObject({ status: 'rejected', code: 'SANDBOX_SETTING_OUT_OF_RANGE' });
    expect(send(state, 'set_sandbox_settings', {
      actingCharacterId: actorId, lifespanScaleBp: 1.5,
    }, 'cmd-sandbox-float').result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
  });

  it('starts teaching with the frozen M2 rules and links the start event', () => {
    const staged = stageTeaching(freshWorld('m5-teaching'));
    const state = staged.state;
    const applied = send(state, 'start_teaching', {
      teacherId: staged.teacherId, learnerId: staged.learnerId, skillId: 'taijutsu',
    }, 'cmd-teaching-1');
    expect(applied.result.status).toBe('applied');
    const events = appliedEvents(applied.result);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'education_started', budgetClass: 'public_command' });
    assertValid(applied.state);
    const activity = applied.state.activities.find((item) => item.kind === 'teach')!;
    expect(activity.kind).toBe('teach');
    if (activity.kind === 'teach') {
      expect(activity.startEventId).toBe(events[0]!.id);
      expect(activity.teacherId).toBe(staged.teacherId);
      expect(activity.learnerId).toBe(staged.learnerId);
    }
    expect(applied.state.characters.find((character) => character.characterId === staged.teacherId)?.activeActivityId)
      .toBe(activity.activityId);
    expect(applied.state.characters.find((character) => character.characterId === staged.learnerId)?.activeActivityId)
      .toBe(activity.activityId);

    const missingLearnerGoal = freshWorld('m5-teaching-reject');
    const teacherId = missingLearnerGoal.politics.controlledCharacterId!;
    const learner = missingLearnerGoal.characters.find((character) =>
      character.status === 'living' && character.characterId !== teacherId && character.locationId === HIDDEN_LEAF)!;
    expect(send(missingLearnerGoal, 'start_teaching', {
      teacherId, learnerId: learner.characterId, skillId: 'taijutsu',
    }, 'cmd-teaching-reject').result).toMatchObject({ status: 'rejected', code: 'TEACHER_SKILL_BELOW_THRESHOLD' });
  });

  it('sets and clears focus with M2 rejection codes', () => {
    let state = freshWorld('m5-focus');
    const target = state.characters.find((character) =>
      character.status === 'living' && character.characterId !== state.politics.controlledCharacterId)!.characterId;
    const applied = send(state, 'set_focus', { characterId: target }, 'cmd-focus-1');
    expect(applied.result.status).toBe('applied');
    expect(applied.state.focusCharacterId).toBe(target);
    const events = appliedEvents(applied.result);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'legacy_focus_changed',
      budgetClass: 'public_command',
      payload: { previousId: null, currentId: target, reason: 'observer_selected' },
    });
    assertValid(applied.state);
    state = applied.state;

    expect(send(state, 'set_focus', { characterId: target }, 'cmd-focus-same').result)
      .toMatchObject({ status: 'rejected', code: 'FOCUS_ALREADY_SET' });
    expect(send(state, 'set_focus', { characterId: 'character_missing' }, 'cmd-focus-unknown').result)
      .toMatchObject({ status: 'rejected', code: 'UNKNOWN_CHARACTER' });
    const cleared = send(state, 'set_focus', { characterId: null }, 'cmd-focus-clear');
    expect(cleared.result.status).toBe('applied');
    expect(cleared.state.focusCharacterId).toBeNull();
    assertValid(cleared.state);
  });

  it('creates a v5 birth bundle with bloodline, affiliation and count handling', () => {
    const base = freshWorld('m5-birth');
    const bloodlineParent = base.characters
      .filter((character) => character.status === 'living'
        && character.bloodlineId !== null
        && character.birthMonthIndex <= -180)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
    const applied = send(base, 'create_birth', birthPayload([bloodlineParent.characterId]), 'cmd-birth-1');
    expect(applied.result.status).toBe('applied');
    const events = appliedEvents(applied.result);
    expect(events.map((event) => event.type)).toEqual(['character_born', 'parentage_established', 'character_initialized']);
    const birthEnvelopes = events.map((event) => event as unknown as {
      budgetClass: string;
      eventFormatVersion: number;
    });
    expect(birthEnvelopes.every((event) => event.budgetClass === 'public_command')).toBe(true);
    expect(birthEnvelopes.every((event) => event.eventFormatVersion === 5)).toBe(true);
    const childId = (events[0]!.payload as { characterId: string }).characterId;
    expect((events[0]!.payload as { inheritedBloodlineId: string | null }).inheritedBloodlineId).toBe(bloodlineParent.bloodlineId);
    expect(childId).toBe(deriveStableId('character', `${base.worldId}|birth|cmd-birth-1`));
    assertValid(applied.state);
    const child = applied.state.characters.find((character) => character.characterId === childId)!;
    expect(child.status).toBe('living');
    expect(child.professionId).toBeNull();
    expect(child.bloodlineId).toBe(bloodlineParent.bloodlineId);
    expect(child.birthMonthIndex).toBe(0);
    expect(applied.state.currentMonthBirthCount).toBe(1);
    expect(applied.state.parentage.find((record) => record.childId === childId)).toMatchObject({
      biologicalParentIds: [bloodlineParent.characterId],
    });
    expect(applied.state.politics.clanMemberships.find((membership) =>
      membership.characterId === childId && membership.status === 'active')?.clanId)
      .toBe(base.politics.clanMemberships.find((membership) =>
        membership.characterId === bloodlineParent.characterId && membership.status === 'active')?.clanId);

    const rejects = freshWorld('m5-birth-reject');
    expect(send(rejects, 'create_birth', {
      ...birthPayload(), templateId: 'shinobi-m5:character-99',
    }, 'cmd-birth-bad-template').result).toMatchObject({ status: 'rejected', code: 'UNKNOWN_TEMPLATE' });
    expect(send(rejects, 'create_birth', {
      ...birthPayload(), locationId: 'shinobi-m5:unknown',
    }, 'cmd-birth-bad-location').result).toMatchObject({ status: 'rejected', code: 'UNKNOWN_LOCATION' });
    expect(send(rejects, 'create_birth', {
      ...birthPayload(), locationId: 'shinobi-m3:province-p8',
    }, 'cmd-birth-location').result).toMatchObject({ status: 'rejected', code: 'LOCATION_NOT_ALLOWED' });
    expect(send(rejects, 'create_birth', birthPayload(['character_missing']), 'cmd-birth-parent').result)
      .toMatchObject({ status: 'rejected', code: 'UNKNOWN_CHARACTER' });
    const adultId = rejects.politics.controlledCharacterId!;
    expect(send(rejects, 'create_birth', birthPayload([adultId, adultId]), 'cmd-birth-duplicate').result)
      .toMatchObject({ status: 'rejected', code: 'INVALID_PARENTAGE' });
    expect(send(rejects, 'create_birth', birthPayload([adultId, adultId, adultId]), 'cmd-birth-many').result)
      .toMatchObject({ status: 'rejected', code: 'INVALID_PARENTAGE' });
    // A newborn is below the frozen 180-month biological parent age threshold.
    const firstBirth = send(rejects, 'create_birth', birthPayload(), 'cmd-birth-reject-newborn');
    expect(firstBirth.result.status).toBe('applied');
    const newbornId = deriveStableId('character', `${rejects.worldId}|birth|cmd-birth-reject-newborn`);
    const young = send(firstBirth.state, 'create_birth', birthPayload([newbornId]), 'cmd-birth-reject-young');
    expect(young.result).toMatchObject({ status: 'rejected', code: 'PARENT_TOO_YOUNG' });
    expect(young.state).toBe(firstBirth.state);
    const deadParentState = structuredClone(rejects);
    const deadParent = deadParentState.characters.find((character) =>
      character.status === 'living' && character.characterId !== deadParentState.politics.controlledCharacterId)!;
    deadParent.status = 'deceased';
    deadParent.deathMonthIndex = 0;
    deadParent.deathCause = 'age';
    deadParent.goalIds = [];
    deadParent.activeActivityId = null;
    for (const goal of deadParentState.goals) {
      if (goal.actorId === deadParent.characterId && goal.status === 'open') goal.status = 'cancelled';
    }
    const deadParentHealth = deadParentState.healthByCharacterId[deadParent.characterId]!;
    deadParentHealth.vitality = 0;
    deadParentHealth.energy = 0;
    deadParentHealth.injuries = [];
    deadParentHealth.captivity = null;
    assertValid(deadParentState);
    const deceased = send(deadParentState, 'create_birth', birthPayload([deadParent.characterId]), 'cmd-birth-dead-parent');
    expect(deceased.result).toMatchObject({ status: 'rejected', code: 'PARENT_DECEASED' });
    expect(deceased.state).toBe(deadParentState);
  });

  it('enforces the 32-per-month birth cap and the 128-living cap atomically', () => {
    let state = freshWorld('m5-birth-caps');
    for (let index = 0; index < 32; index += 1) {
      const outcome = send(state, 'create_birth', birthPayload(), `cmd-birth-cap-${index}`);
      expect(outcome.result.status).toBe('applied');
      state = outcome.state;
    }
    expect(state.characters.filter((character) => character.status === 'living')).toHaveLength(104);
    const capped = send(state, 'create_birth', birthPayload(), 'cmd-birth-cap-over');
    expect(capped.result).toMatchObject({ status: 'rejected', code: 'BIRTH_MONTH_CAP' });
    expect(capped.state).toBe(state);

    state = advance(state);
    for (let index = 0; index < 24; index += 1) {
      const outcome = send(state, 'create_birth', birthPayload(), `cmd-birth-live-${index}`);
      expect(outcome.result.status).toBe('applied');
      state = outcome.state;
    }
    expect(state.characters.filter((character) => character.status === 'living')).toHaveLength(128);
    const livingOver = send(state, 'create_birth', birthPayload(), 'cmd-birth-living-over');
    expect(livingOver.result).toMatchObject({ status: 'rejected', code: 'CHARACTER_CAP' });
    expect(livingOver.state).toBe(state);
  }, 120_000);
});

describe('M5 inherited M3/M4 commands', () => {
  function currencyAccount(settlementId: string): string {
    return accountId(settlementId, 'shinobi-m3:resource-currency');
  }

  it('creates, accepts at target, cancels and transfers resources under frozen M3 rules', () => {
    let state = freshWorld('m5-contracts');
    const actorId = state.politics.controlledCharacterId!;
    const issuerAccount = currencyAccount('shinobi-m3:settlement-s1');

    const offer = stageOpenOffer(state, HIDDEN_LEAF, 12, 'accept-at-target');
    state = offer.state;
    const accepted = send(state, 'accept_contract', {
      actingCharacterId: actorId, contractId: offer.contractId,
    }, 'cmd-contract-accept-1');
    expect(accepted.result.status).toBe('applied');
    const acceptEvents = appliedEvents(accepted.result);
    expect(acceptEvents.map((event) => event.type)).toEqual([
      'contract_accepted', 'contract_completed', 'contract_settled',
    ]);
    assertValid(accepted.state);
    expect(accepted.state.contracts.some((contract) => contract.contractId === offer.contractId)).toBe(false);
    const currencyTotal = accepted.state.economy.accounts
      .reduce((sum, account) => sum + (account.resourceId === 'shinobi-m3:resource-currency' ? account.balance : 0), 0);
    expect(currencyTotal).toBe(144);
    state = accepted.state;

    const second = send(state, 'create_contract', {
      actingCharacterId: actorId,
      issuerAccountId: issuerAccount,
      objective: { kind: 'reach_province', targetProvinceId: RIVER_CROSSING },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
    }, 'cmd-contract-create-2');
    expect(second.result.status).toBe('applied');
    state = second.state;
    const secondId = (appliedEvents(second.result).find((event) => event.type === 'contract_created') as unknown as {
      payload: { readonly contractId: string };
    }).payload.contractId;
    const cancelled = send(state, 'cancel_contract', {
      actingCharacterId: actorId, contractId: secondId,
    }, 'cmd-contract-cancel-1');
    expect(cancelled.result.status).toBe('applied');
    expect(appliedEvents(cancelled.result).map((event) => event.type))
      .toEqual(['contract_cancelled', 'contract_settled']);
    assertValid(cancelled.state);
    expect(cancelled.state.contracts.some((contract) => contract.contractId === secondId)).toBe(false);
    state = cancelled.state;

    const sourceAccount = accountId('shinobi-m3:settlement-s1', 'shinobi-m3:resource-food');
    const destinationAccount = accountId('shinobi-m3:settlement-s2', 'shinobi-m3:resource-food');
    const foodTotalBefore = state.economy.accounts
      .filter((account) => account.resourceId === 'shinobi-m3:resource-food')
      .reduce((sum, account) => sum + account.balance, 0);
    const transferred = send(state, 'transfer_resources', {
      actingCharacterId: actorId,
      sourceAccountId: sourceAccount,
      destinationAccountId: destinationAccount,
      resourceId: 'shinobi-m3:resource-food',
      quantity: 2,
    }, 'cmd-transfer-1');
    expect(transferred.result.status).toBe('applied');
    expect(appliedEvents(transferred.result).map((event) => event.type)).toEqual(['resources_transferred']);
    assertValid(transferred.state);
    const foodTotalAfter = transferred.state.economy.accounts
      .filter((account) => account.resourceId === 'shinobi-m3:resource-food')
      .reduce((sum, account) => sum + account.balance, 0);
    expect(foodTotalAfter).toBe(foodTotalBefore);
    expect(transferred.state.economy.accounts.find((account) => account.accountId === sourceAccount)!.balance)
      .toBe(state.economy.accounts.find((account) => account.accountId === sourceAccount)!.balance - 2);

    const settled = transferred.state;
    expect(send(settled, 'create_contract', {
      actingCharacterId: actorId,
      issuerAccountId: 'account_missing',
      objective: { kind: 'reach_province', targetProvinceId: RIVER_CROSSING },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
    }, 'cmd-contract-bad-issuer').result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    expect(send(settled, 'accept_contract', {
      actingCharacterId: actorId, contractId: 'contract_missing',
    }, 'cmd-contract-accept-missing').result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    expect(send(settled, 'cancel_contract', {
      actingCharacterId: actorId, contractId: 'contract_missing',
    }, 'cmd-contract-cancel-missing').result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    expect(send(settled, 'transfer_resources', {
      actingCharacterId: actorId,
      sourceAccountId: accountId('shinobi-m3:settlement-s2', 'shinobi-m3:resource-food'),
      destinationAccountId: destinationAccount,
      resourceId: 'shinobi-m3:resource-food',
      quantity: 1,
    }, 'cmd-transfer-unauthorized').result).toMatchObject({ status: 'rejected', code: 'OFFICE_PERMISSION_DENIED' });
  });

  it('grants and revokes a delegation with frozen authority rules', () => {
    let state = freshWorld('m5-delegation');
    const actorId = state.politics.controlledCharacterId!;
    const delegate = state.characters
      .filter((character) => character.status === 'living' && character.characterId !== actorId)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
    const granted = send(state, 'set_delegation', {
      actingCharacterId: actorId,
      officeId: 'shinobi-m3:office-authority-s1',
      delegateId: delegate.characterId,
      permissions: ['account.spend:shinobi-m3:settlement-s1'],
      expiresMonthIndex: null,
    }, 'cmd-delegation-grant');
    expect(granted.result.status).toBe('applied');
    expect(appliedEvents(granted.result).map((event) => event.type)).toEqual(['delegation_granted']);
    assertValid(granted.state);
    const delegationId = granted.state.politics.delegations[0]!.delegationId;
    state = granted.state;

    const revoked = send(state, 'revoke_delegation', {
      actingCharacterId: actorId, delegationId,
    }, 'cmd-delegation-revoke');
    expect(revoked.result.status).toBe('applied');
    expect(appliedEvents(revoked.result).map((event) => event.type)).toEqual(['delegation_revoked']);
    assertValid(revoked.state);
    expect(revoked.state.politics.delegations).toEqual([]);

    const denied = send(state, 'set_delegation', {
      actingCharacterId: actorId,
      officeId: 'shinobi-m3:office-authority-s1',
      delegateId: delegate.characterId,
      permissions: ['account.spend:shinobi-m3:settlement-s2'],
      expiresMonthIndex: null,
    }, 'cmd-delegation-denied');
    expect(denied.result).toMatchObject({ status: 'rejected', code: 'OFFICE_PERMISSION_DENIED' });
    expect(denied.state).toBe(state);
    expect(send(revoked.state, 'revoke_delegation', {
      actingCharacterId: actorId, delegationId: 'delegation_missing',
    }, 'cmd-delegation-revoke-missing').result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
  });

  it('starts contract-bound travel and advances until the contract completes', () => {
    let state = freshWorld('m5-contract-travel');
    const actorId = state.politics.controlledCharacterId!;
    const offer = stageOpenOffer(state, RIVER_CROSSING, 12, 'travel');
    state = offer.state;
    const contractId = offer.contractId;
    const accepted = send(state, 'accept_contract', { actingCharacterId: actorId, contractId }, 'cmd-travel-contract-accept');
    expect(accepted.result.status).toBe('applied');
    expect(appliedEvents(accepted.result).map((event) => event.type)).toEqual(['contract_accepted']);
    assertValid(accepted.state);
    state = accepted.state;

    const started = send(state, 'start_travel', { actingCharacterId: actorId, contractId }, 'cmd-travel-contract-start');
    expect(started.result.status).toBe('applied');
    expect(appliedEvents(started.result).map((event) => event.type)).toEqual(['activity_started']);
    assertValid(started.state);
    state = started.state;

    let completed = false;
    for (let month = 0; month < 6 && !completed; month += 1) {
      const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
      if (outcome.result.status !== 'applied') {
        throw new Error(`travel month rejected: ${outcome.result.status === 'rejected' ? `${outcome.result.code} ${outcome.result.message}` : outcome.result.status}`);
      }
      const events = outcome.result.events as unknown as M5ArchiveEvent[];
      completed = events.some((event) => event.type === 'contract_settled'
        && (event.payload as { outcome?: string }).outcome === 'completed');
      state = outcome.state;
      assertValid(state);
    }
    expect(completed).toBe(true);
    expect(state.characters.find((character) => character.characterId === actorId)?.locationId).toBe(RIVER_CROSSING);
    expect(state.contracts.some((contract) => contract.contractId === contractId)).toBe(false);
  });
});

describe('M5 fresh-world genesis contract offer', () => {
  it('accepts, travels and completes the NPC-issued offer on a normally created world', () => {
    const runFlow = (seed: string) => {
      let state = freshWorld(seed);
      const actorId = state.politics.controlledCharacterId!;
      const offer = state.contracts.find((contract) =>
        contract.status === 'open' && contract.issuerCharacterId !== actorId)!;
      expect(offer).toBeDefined();
      const offerId = offer.contractId;
      const issuerAccountId = offer.issuerAccountId;
      const rewardAccountId = accountId('shinobi-m3:settlement-s1', 'shinobi-m3:resource-currency');
      const issuerBefore = state.economy.accounts.find((account) => account.accountId === issuerAccountId)!.balance;
      const rewardBefore = state.economy.accounts.find((account) => account.accountId === rewardAccountId)!.balance;
      expect(issuerBefore).toBe(23);

      const accepted = send(state, 'accept_contract', {
        actingCharacterId: actorId, contractId: offerId,
      }, 'cmd-genesis-accept');
      expect(accepted.result.status).toBe('applied');
      expect(appliedEvents(accepted.result).map((event) => event.type)).toEqual(['contract_accepted']);
      const acceptedContract = accepted.state.contracts.find((contract) => contract.contractId === offerId)!;
      expect(acceptedContract.issuerCharacterId).toBe(offer.issuerCharacterId);
      expect(acceptedContract.issuerOfficeId).toBe(offer.issuerOfficeId);
      expect(acceptedContract.recipientCharacterId).toBe(actorId);
      state = accepted.state;

      const started = send(state, 'start_travel', {
        actingCharacterId: actorId, contractId: offerId,
      }, 'cmd-genesis-travel');
      expect(started.result.status).toBe('applied');
      state = started.state;

      let terminalTypes: string[] = [];
      for (let month = 0; month < 6 && terminalTypes.length === 0; month += 1) {
        const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
        if (outcome.result.status !== 'applied') {
          throw new Error(`genesis travel month rejected: ${outcome.result.status === 'rejected' ? outcome.result.code : outcome.result.status}`);
        }
        terminalTypes = (outcome.result.events as unknown as M5ArchiveEvent[])
          .filter((event) => event.type === 'contract_completed' || event.type === 'contract_settled')
          .map((event) => event.type);
        state = outcome.state;
        assertValid(state);
      }
      expect(terminalTypes).toEqual(['contract_completed', 'contract_settled']);
      expect(state.contracts.some((contract) => contract.contractId === offerId)).toBe(false);
      expect(state.economy.accounts.some((account) => account.kind === 'escrow' && account.contractId === offerId)).toBe(false);
      expect(state.economy.accounts.find((account) => account.accountId === issuerAccountId)!.balance).toBe(issuerBefore);
      expect(state.economy.accounts.find((account) => account.accountId === rewardAccountId)!.balance).toBe(rewardBefore + 1);
      const currencyTotal = state.economy.accounts
        .reduce((sum, account) => sum + (account.resourceId === 'shinobi-m3:resource-currency' ? account.balance : 0), 0);
      expect(currencyTotal).toBe(144);
      return state;
    };
    const first = runFlow('m5-genesis-flow');
    const second = runFlow('m5-genesis-flow');
    expect(hashM5WorldState(second)).toBe(hashM5WorldState(first));
    expect(second).toEqual(first);
  }, 120_000);

  it('leaves the unaccepted genesis offer open or assigns it to an NPC on the first advance', () => {
    const world = freshWorld('m5-genesis-npc');
    const actorId = world.politics.controlledCharacterId!;
    const offer = world.contracts.find((contract) =>
      contract.status === 'open' && contract.issuerCharacterId !== actorId)!;
    expect(offer).toBeDefined();
    const next = advance(world);
    const acceptedByNpc = (next.events as unknown as M5ArchiveEvent[]).filter((event) =>
      event.type === 'contract_accepted'
      && (event.payload as { contractId?: string }).contractId === offer.contractId);
    const stillOpen = next.contracts.some((contract) => contract.contractId === offer.contractId && contract.status === 'open');
    expect(acceptedByNpc.length + (stillOpen ? 1 : 0)).toBe(1);
    for (const event of acceptedByNpc) {
      expect((event.payload as { recipientCharacterId?: string }).recipientCharacterId).not.toBe(actorId);
    }
  }, 120_000);

  it('refunds the genesis escrow exactly once when the accepted offer expires', { timeout: 300_000 }, () => {
    let state = freshWorld('m5-genesis-expiry');
    const actorId = state.politics.controlledCharacterId!;
    const offer = state.contracts.find((contract) =>
      contract.status === 'open' && contract.issuerCharacterId !== actorId)!;
    expect(offer).toBeDefined();
    const issuerAccountId = offer.issuerAccountId;
    expect(state.economy.accounts.find((account) => account.accountId === issuerAccountId)!.balance).toBe(23);
    const accepted = send(state, 'accept_contract', {
      actingCharacterId: actorId, contractId: offer.contractId,
    }, 'cmd-genesis-expiry-accept');
    expect(accepted.result.status).toBe('applied');
    state = accepted.state;

    const failedEvents: M5ArchiveEvent[] = [];
    const settledEvents: M5ArchiveEvent[] = [];
    for (let month = state.clock.monthIndex; month < 13; month += 1) {
      const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
      if (outcome.result.status !== 'applied') {
        throw new Error(`genesis expiry month rejected: ${outcome.result.status === 'rejected' ? outcome.result.code : outcome.result.status}`);
      }
      const events = outcome.result.events as unknown as M5ArchiveEvent[];
      failedEvents.push(...events.filter((event) => event.type === 'contract_failed'));
      settledEvents.push(...events.filter((event) => event.type === 'contract_settled'));
      state = outcome.state;
      assertValid(state);
    }
    expect(state.clock.monthIndex).toBe(13);
    const offerFailures = failedEvents.filter((event) =>
      (event.payload as { contractId?: string }).contractId === offer.contractId);
    expect(offerFailures).toHaveLength(1);
    expect((offerFailures[0]!.payload as { reason?: string }).reason).toBe('deadline');
    const offerSettlements = settledEvents.filter((event) =>
      (event.payload as { contractId?: string }).contractId === offer.contractId);
    expect(offerSettlements).toHaveLength(1);
    expect((offerSettlements[0]!.payload as { outcome?: string }).outcome).toBe('failed');
    expect(state.contracts.some((contract) => contract.contractId === offer.contractId)).toBe(false);
    expect(state.economy.accounts.some((account) => account.kind === 'escrow' && account.contractId === offer.contractId)).toBe(false);
    expect(state.economy.accounts.find((account) => account.accountId === issuerAccountId)!.balance).toBe(24);
    const currencyTotal = state.economy.accounts
      .reduce((sum, account) => sum + (account.resourceId === 'shinobi-m3:resource-currency' ? account.balance : 0), 0);
    expect(currencyTotal).toBe(144);

    const extra = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (extra.result.status !== 'applied') throw new Error('extra expiry month rejected');
    expect((extra.result.events as unknown as M5ArchiveEvent[]).filter((event) => event.type === 'contract_settled'))
      .toHaveLength(0);
    assertValid(extra.state);
  });
});

describe('M5 combat and captivity commands', () => {
  it('resolves a combat encounter, applies health operations and keeps the result schema valid', () => {
    const staged = stageCombat(advance(freshWorld('m5-combat')));
    const outcome = send(staged.state, 'start_combat', combatPayload(staged.allyId, staged.opponentId), 'cmd-combat-1');
    expect(outcome.result.status).toBe('applied');
    const events = appliedEvents(outcome.result);
    expect(events[0]!.type).toBe('combat_encounter_started');
    expect(events[events.length - 1]!.type).toBe('combat_encounter_resolved');
    expect(events.every((event) => 'commandExecutionId' in event && event.commandExecutionId === 'cmd-combat-1')).toBe(true);
    expect(events.every((event) => (event as unknown as { eventFormatVersion?: number }).eventFormatVersion === 5)).toBe(true);
    assertValid(outcome.state);
    expect(outcome.state.revision).toBe(staged.state.revision + 1);
    expect(outcome.state.currentMonthCombatEncounterCount).toBe(1);
    const budget = checkM5EventBudget({
      monthIndex: outcome.state.clock.monthIndex,
      historyComplete: true,
      unclassifiedLegacyEvents: currentArchive(outcome.state).budget.unclassifiedLegacyEvents,
      emissions: currentArchive(outcome.state).budget.emissions,
    });
    expect(budget).toEqual({ ok: true });
  });

  it('rejects start_combat on unknown arenas atomically', () => {
    const staged = stageCombat(advance(freshWorld('m5-combat-reject')));
    const payload = { ...combatPayload(staged.allyId, staged.opponentId), arenaId: 'shinobi-m5:unknown-arena' };
    const outcome = send(staged.state, 'start_combat', payload, 'cmd-combat-bad-arena');
    expect(outcome.result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    expect(outcome.state).toBe(staged.state);
  });

  it('rejects captivity commands on non-captives and missing travel contracts atomically', () => {
    const base = advance(freshWorld('m5-command-rejects'));
    const actorId = base.politics.controlledCharacterId!;
    expect(send(base, 'attempt_escape', { captiveCharacterId: actorId }, 'cmd-escape-not-captive').result)
      .toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    const other = base.characters
      .filter((character) => character.status === 'living' && character.characterId !== actorId)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
    expect(send(base, 'release_captive', { captiveCharacterId: other.characterId }, 'cmd-release-not-captive').result)
      .toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
    expect(send(base, 'start_travel', { actingCharacterId: actorId, contractId: 'contract_missing' }, 'cmd-travel-missing').result)
      .toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
  });

  it('interrupts start_combat on focused death when requested', () => {
    const staged = stageCombat(advance(freshWorld('m5-combat-interrupt')));
    const state = staged.state;
    // Opponent is one hit from finishing; a second opponent keeps the round open.
    state.healthByCharacterId[staged.opponentId]!.vitality = 1;
    state.healthByCharacterId[staged.opponentId]!.energy = 0;
    const extra = state.characters
      .filter((character) => character.status === 'living'
        && character.characterId !== staged.allyId && character.characterId !== staged.opponentId)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
    extra.locationId = HIDDEN_LEAF;
    extra.activeActivityId = null;
    state.activities = state.activities.filter((activity) => activity.actorId !== extra.characterId);
    assertValid(state);
    const focus = send(state, 'set_focus', { characterId: staged.opponentId }, 'cmd-combat-focus');
    expect(focus.result.status).toBe('applied');
    const focusedState = focus.state;
    const payload = {
      ...combatPayload(staged.allyId, staged.opponentId, 'important-events'),
      opponentIds: [staged.opponentId, extra.characterId].sort(compareStableIds),
      ordersByCharacterId: {
        [staged.allyId]: [
          { condition: { kind: 'always' }, actionId: 'finish', techniqueId: null },
          { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_M5_TECHNIQUE },
          { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
        ],
      },
    };
    const outcome = send(focusedState, 'start_combat', payload, 'cmd-combat-interrupt');
    expect(outcome.result.status).toBe('interrupted');
    if (outcome.result.status !== 'interrupted') throw new Error('expected interrupted');
    expect(outcome.result.pauseReason).toBe('FOCUSED_CHARACTER_DIED');
    const result = outcome.result;
    if (result.status !== 'interrupted') throw new Error('expected interrupted');
    const eventId = result.eventId;
    const death = result.events.find((event) => event.id === eventId);
    expect(death?.type).toBe('character_died');
    assertValid(outcome.state);
    expect(outcome.state.revision).toBe(focusedState.revision + 1);
  });

  it('attempts escape and releases a captive with one captivity event each', () => {
    const base = advance(freshWorld('m5-captivity'));
    const captiveId = base.politics.controlledCharacterId!;
    const captor = base.characters
      .filter((character) => character.status === 'living' && character.characterId !== captiveId)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
    const escapeState = structuredClone(base);
    escapeState.healthByCharacterId[captiveId]!.captivity = { captorCharacterId: captor.characterId, capturedMonthIndex: 0 };
    escapeState.healthByCharacterId[captor.characterId]!.vitality = 0;
    assertValid(escapeState);
    const escaped = send(escapeState, 'attempt_escape', { captiveCharacterId: captiveId }, 'cmd-escape-1');
    expect(escaped.result.status).toBe('applied');
    const escapeEvents = appliedEvents(escaped.result);
    expect(escapeEvents.map((event) => event.type)).toEqual(['captive_escape_succeeded']);
    expect((escapeEvents[0] as unknown as { budgetClass?: string }).budgetClass).toBe('captivity');
    assertValid(escaped.state);
    expect(escaped.state.healthByCharacterId[captiveId]!.captivity).toBeNull();
    expect(escaped.state.healthByCharacterId[captiveId]!.lastCaptivityExitMonthIndex).toBe(base.clock.monthIndex);

    const releaseState = structuredClone(base);
    const captive = releaseState.characters
      .filter((character) => character.status === 'living' && character.characterId !== captiveId)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
    captive.locationId = releaseState.characters.find((character) => character.characterId === captiveId)!.locationId;
    releaseState.healthByCharacterId[captive.characterId]!.captivity = { captorCharacterId: captiveId, capturedMonthIndex: 0 };
    assertValid(releaseState);
    const released = send(releaseState, 'release_captive', { captiveCharacterId: captive.characterId }, 'cmd-release-1');
    expect(released.result.status).toBe('applied');
    const releaseEvents = appliedEvents(released.result);
    expect(releaseEvents.map((event) => event.type)).toEqual(['captive_released']);
    expect((releaseEvents[0]!.payload as { reason: string }).reason).toBe('authorized_command');
    assertValid(released.state);
    expect(released.state.healthByCharacterId[captive.characterId]!.captivity).toBeNull();
  });
});

describe('M5 monthly advance pipeline', () => {
  it('runs an ordered month, reconciles counters and keeps every M5 invariant', () => {
    const state = freshWorld('m5-month-pipeline');
    const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    expect(outcome.result.status).toBe('applied');
    if (outcome.result.status !== 'applied') throw new Error('expected applied');
    const events = outcome.result.events as unknown as M5ArchiveEvent[];
    expect(events[0]!.type).toBe('month_advanced');
    expect(events[0]!.monthIndex).toBe(1);
    expect(events.filter((event) => event.type === 'settlement_month_settled')).toHaveLength(6);
    expect(events.some((event) => event.type === 'goal_selected')).toBe(true);
    expect(events.some((event) => event.type === 'activity_started')).toBe(true);
    assertValid(outcome.state);
    expect(outcome.state.clock.monthIndex).toBe(1);
    expect(outcome.state.revision).toBe(state.revision + 1);
    expect(outcome.state.currentMonthEventCount).toBe(events.length);
    expect(outcome.state.currentMonthBirthCount).toBe(0);
    const monthlyId = deriveStableId('cmd', `m5-month|${state.worldId}|1`);
    expect(outcome.state.currentMonthCommandExecutionIds).toEqual([monthlyId]);
    const budget = checkM5EventBudget({
      monthIndex: outcome.state.clock.monthIndex,
      historyComplete: true,
      unclassifiedLegacyEvents: currentArchive(outcome.state).budget.unclassifiedLegacyEvents,
      emissions: currentArchive(outcome.state).budget.emissions,
    });
    expect(budget).toEqual({ ok: true });
  });

  it('rejects the month budget atomically at exact cap / one over', () => {
    const state = freshWorld('m5-month-budget');
    const baseline = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    expect(baseline.result.status).toBe('applied');
    if (baseline.result.status !== 'applied') return;
    const monthlyId = deriveStableId('cmd', `m5-month|${state.worldId}|1`);
    const baselineInherited = (baseline.result.events as unknown as M5ArchiveEvent[])
      .filter((event) => eventBudgetFields(event)?.budgetClass === 'inherited_pipeline').length;
    const exactExtra = 642 - baselineInherited;
    expect(exactExtra).toBeGreaterThan(0);
    const archived = Array.from({ length: exactExtra }, (): M5BudgetEmission => ({
      budgetClass: 'inherited_pipeline',
      source: 'advance',
      commandExecutionId: monthlyId,
      contractId: null,
      settlementId: null,
    }));
    const archive = nextArchive(state);
    const exact = advanceM5Month({
      state,
      archive: { ...archive, budget: { ...archive.budget, emissions: archived } },
      interruptionPolicy: 'none',
    });
    expect(exact.result.status).toBe('applied');
    expect(hashM5WorldState(exact.state)).toBe(hashM5WorldState(baseline.state));

    const over = advanceM5Month({
      state,
      archive: {
        ...archive,
        budget: {
          ...archive.budget,
          emissions: [...archived, {
            budgetClass: 'inherited_pipeline',
            source: 'advance',
            commandExecutionId: monthlyId,
            contractId: null,
            settlementId: null,
          }],
        },
      },
      interruptionPolicy: 'none',
    });
    expect(over.result.status).toBe('rejected');
    if (over.result.status === 'rejected') expect(over.result.code).toBe('MONTH_EVENT_BUDGET_EXCEEDED');
    expect(over.state).toBe(state);
  });

  it('pauses on controlled-character death with precedence over focused death', () => {
    let state = freshWorld('m5-month-controlled-death');
    const controlledId = state.politics.controlledCharacterId!;
    const focusId = state.characters
      .find((character) => character.status === 'living' && character.characterId !== controlledId)!.characterId;
    const sandbox = send(state, 'set_sandbox_settings', {
      actingCharacterId: controlledId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-death-sandbox');
    expect(sandbox.result.status).toBe('applied');
    const focused = send(sandbox.state, 'set_focus', { characterId: focusId }, 'cmd-death-focus');
    expect(focused.result.status).toBe('applied');
    state = focused.state;
    forceMortality(state, [controlledId, focusId]);
    const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'important-events' });
    expect(outcome.result.status).toBe('interrupted');
    if (outcome.result.status !== 'interrupted') throw new Error('expected interrupted');
    expect(outcome.result.pauseReason).toBe('CONTROLLED_CHARACTER_DIED');
    const controlledResult = outcome.result;
    if (controlledResult.status !== 'interrupted') throw new Error('expected interrupted');
    const controlledEventId = controlledResult.eventId;
    const death = controlledResult.events.find((event) => event.id === controlledEventId) as unknown as M5ArchiveEvent;
    expect(death.type).toBe('character_died');
    expect((death.payload as { characterId: string }).characterId).toBe(controlledId);
    assertValid(outcome.state);
    expect(outcome.state.revision).toBe(state.revision + 1);
  });

  it('pauses on focused-character death when the controlled character survives', () => {
    let state = freshWorld('m5-month-focused-death');
    const controlledId = state.politics.controlledCharacterId!;
    const focusId = state.characters
      .filter((character) => character.status === 'living' && character.characterId !== controlledId)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!.characterId;
    const sandbox = send(state, 'set_sandbox_settings', {
      actingCharacterId: controlledId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-focus-death-sandbox');
    const focused = send(sandbox.state, 'set_focus', { characterId: focusId }, 'cmd-focus-death-focus');
    state = focused.state;
    forceMortality(state, [focusId]);
    const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'important-events' });
    expect(outcome.result.status).toBe('interrupted');
    if (outcome.result.status !== 'interrupted') throw new Error('expected interrupted');
    expect(outcome.result.pauseReason).toBe('FOCUSED_CHARACTER_DIED');
    const focusedResult = outcome.result;
    if (focusedResult.status !== 'interrupted') throw new Error('expected interrupted');
    const focusedEventId = focusedResult.eventId;
    const death = focusedResult.events.find((event) => event.id === focusedEventId) as unknown as M5ArchiveEvent;
    expect((death.payload as { characterId: string }).characterId).toBe(focusId);
    assertValid(outcome.state);
  });

  it('scales mortality thresholds with sandbox settings without altering default rules', () => {
    const defaultState = freshWorld('m5-sandbox-mortality');
    const targetId = defaultState.characters
      .filter((character) => character.status === 'living'
        && character.characterId !== defaultState.politics.controlledCharacterId)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!.characterId;

    const shortBase = structuredClone(defaultState);
    const shortSet = send(shortBase, 'set_sandbox_settings', {
      actingCharacterId: shortBase.politics.controlledCharacterId!, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-mortality-sandbox');
    expect(shortSet.result.status).toBe('applied');
    const shortState = structuredClone(shortSet.state);

    forceMortality(defaultState, [targetId]);
    forceMortality(shortState, [targetId]);
    const defaultMonth = advanceM5Month({ state: defaultState, archive: nextArchive(defaultState), interruptionPolicy: 'none' });
    const shortMonth = advanceM5Month({ state: shortState, archive: nextArchive(shortState), interruptionPolicy: 'none' });
    expect(defaultMonth.result.status).toBe('applied');
    expect(shortMonth.result.status).toBe('applied');
    if (defaultMonth.result.status !== 'applied' || shortMonth.result.status !== 'applied') return;
    const defaultDeaths = (defaultMonth.result.events as unknown as M5ArchiveEvent[]).filter((event) => event.type === 'character_died');
    const shortDeaths = (shortMonth.result.events as unknown as M5ArchiveEvent[]).filter((event) => event.type === 'character_died');
    expect(defaultDeaths).toHaveLength(0);
    expect(shortDeaths).toHaveLength(1);
    expect((shortDeaths[0]!.payload as { characterId: string }).characterId).toBe(targetId);
    assertValid(defaultMonth.state);
    assertValid(shortMonth.state);
    expect(defaultMonth.state.characters.find((character) => character.characterId === targetId)?.status).toBe('living');
    expect(shortMonth.state.characters.find((character) => character.characterId === targetId)?.status).toBe('deceased');
  });

  it('resolves clan leadership death succession, vacancy and a later vacancy appointment', () => {
    let state = freshWorld('m5-clan-leadership');
    const controlledId = state.politics.controlledCharacterId!;
    const sandbox = send(state, 'set_sandbox_settings', {
      actingCharacterId: controlledId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-clan-sandbox');
    expect(sandbox.result.status).toBe('applied');
    state = sandbox.state;

    const clan1Leader = CharacterId(state, M5.clan('shinobi-m5:clan-1').initialLeaderTemplateId);
    const clan2Leader = CharacterId(state, M5.clan('shinobi-m5:clan-2').initialLeaderTemplateId);
    const birth = send(state, 'create_birth', birthPayload([clan1Leader]), 'cmd-clan-heir');
    expect(birth.result.status).toBe('applied');
    state = birth.state;
    const childId = deriveStableId('character', `${state.worldId}|birth|cmd-clan-heir`);
    expect(state.politics.clanMemberships.find((membership) =>
      membership.clanId === 'shinobi-m5:clan-1' && membership.characterId === childId && membership.status === 'active'))
      .toBeDefined();
    const clan2ExpectedHeir = state.characters
      .filter((character) => character.status === 'living'
        && state.politics.clanMemberships.some((membership) =>
          membership.clanId === 'shinobi-m5:clan-2' && membership.characterId === character.characterId && membership.status === 'active'))
      .sort((left, right) => left.birthMonthIndex - right.birthMonthIndex || compareStableIds(left.characterId, right.characterId))[0]!.characterId;

    forceMortality(state, [clan1Leader, clan2Leader]);
    const firstMonth = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    expect(firstMonth.result.status).toBe('applied');
    if (firstMonth.result.status !== 'applied') throw new Error('expected applied');
    const firstEvents = firstMonth.result.events as unknown as M5ArchiveEvent[];
    const clanEvents = firstEvents.filter((event) => event.type === 'clan_leader_changed');
    expect(clanEvents).toHaveLength(2);
    expect(clanEvents.every((event) => event.budgetClass === 'clan_leadership')).toBe(true);
    // Sorted by clan id: shinobi-m5:clan-1 then shinobi-m5:clan-2.
    expect(clanEvents.map((event) => (event.payload as { clanId: string }).clanId))
      .toEqual(['shinobi-m5:clan-1', 'shinobi-m5:clan-2']);
    expect(clanEvents[0]!.payload).toMatchObject({
      clanId: 'shinobi-m5:clan-1', previousLeaderId: clan1Leader, leaderId: childId, reason: 'succession',
    });
    expect((clanEvents[0]!.causalRefs as readonly string[]).length).toBeGreaterThan(0);
    expect(clanEvents[1]!.payload).toMatchObject({
      clanId: 'shinobi-m5:clan-2', previousLeaderId: clan2Leader, leaderId: null, reason: 'vacancy',
    });
    assertValid(firstMonth.state);
    expect(firstMonth.state.politics.clans.find((clan) => clan.clanId === 'shinobi-m5:clan-1')?.leaderCharacterId).toBe(childId);
    expect(firstMonth.state.politics.clans.find((clan) => clan.clanId === 'shinobi-m5:clan-2')?.leaderCharacterId).toBeNull();

    const secondMonth = advanceM5Month({
      state: firstMonth.state, archive: nextArchive(firstMonth.state), interruptionPolicy: 'none',
    });
    expect(secondMonth.result.status).toBe('applied');
    if (secondMonth.result.status !== 'applied') throw new Error('expected applied');
    const secondEvents = secondMonth.result.events as unknown as M5ArchiveEvent[];
    const vacancyEvents = secondEvents.filter((event) => event.type === 'clan_leader_changed');
    expect(vacancyEvents).toHaveLength(1);
    expect(vacancyEvents[0]!.payload).toMatchObject({
      clanId: 'shinobi-m5:clan-2', previousLeaderId: null, leaderId: clan2ExpectedHeir, reason: 'vacancy',
    });
    assertValid(secondMonth.state);
    expect(secondMonth.state.politics.clans.find((clan) => clan.clanId === 'shinobi-m5:clan-2')?.leaderCharacterId)
      .toBe(clan2ExpectedHeir);

    const thirdMonth = advanceM5Month({
      state: secondMonth.state, archive: nextArchive(secondMonth.state), interruptionPolicy: 'none',
    });
    expect(thirdMonth.result.status).toBe('applied');
    if (thirdMonth.result.status !== 'applied') throw new Error('expected applied');
    expect((thirdMonth.result.events as unknown as M5ArchiveEvent[])
      .some((event) => event.type === 'clan_leader_changed')).toBe(false);
    assertValid(thirdMonth.state);
  });

  it('transfers control and office/clan leadership to an eligible heir on controlled death', () => {
    let state = freshWorld('m5-control-succession');
    const controlledId = state.politics.controlledCharacterId!;
    const sandbox = send(state, 'set_sandbox_settings', {
      actingCharacterId: controlledId, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'cmd-succession-sandbox');
    state = sandbox.state;
    const birth = send(state, 'create_birth', birthPayload([controlledId]), 'cmd-succession-heir');
    expect(birth.result.status).toBe('applied');
    state = birth.state;
    const childId = deriveStableId('character', `${state.worldId}|birth|cmd-succession-heir`);

    forceMortality(state, [controlledId]);
    const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'important-events' });
    expect(outcome.result.status).toBe('interrupted');
    if (outcome.result.status !== 'interrupted') throw new Error('expected interrupted');
    expect(outcome.result.pauseReason).toBe('CONTROLLED_CHARACTER_DIED');
    assertValid(outcome.state);
    expect(outcome.state.politics.controlledCharacterId).toBe(childId);
    const events = outcome.result.events as unknown as M5ArchiveEvent[];
    expect(events.find((event) => event.type === 'controlled_character_changed')?.payload).toMatchObject({
      previousCharacterId: controlledId, nextCharacterId: childId, reason: 'succession',
    });
    expect(outcome.state.politics.offices.find((office) => office.officeId === 'shinobi-m3:office-authority-s1')?.holderId)
      .toBe(childId);
    expect(outcome.state.politics.clans.find((clan) => clan.clanId === 'shinobi-m3:clan-s1-s3')?.leaderCharacterId)
      .toBe(childId);
    const clanEvent = events.find((event) => event.type === 'clan_leader_changed');
    expect(clanEvent?.payload).toMatchObject({
      clanId: 'shinobi-m3:clan-s1-s3', previousLeaderId: controlledId, leaderId: childId, reason: 'succession',
    });
  });
});

describe('M5 multi-generation campaign', () => {
  function runLineage(seed: string): { state: M5WorldState; successions: string[][]; hashes: string[] } {
    let state = fastForwardBase(seed);
    const controlledChain: string[] = [state.politics.controlledCharacterId!];
    const successionPairs: string[][] = [];
    for (let generation = 0; generation < 3; generation += 1) {
      const currentControlled = state.politics.controlledCharacterId!;
      forceMortality(state, [currentControlled]);
      const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
      if (outcome.result.status !== 'applied') {
        throw new Error(`lineage month rejected: ${outcome.result.status === 'rejected' ? `${outcome.result.code} ${outcome.result.message}` : outcome.result.status}`);
      }
      const events = outcome.result.events as unknown as M5ArchiveEvent[];
      const changed = events.find((event) => event.type === 'controlled_character_changed');
      expect(changed).toBeDefined();
      const nextControlled = outcome.state.politics.controlledCharacterId;
      expect(nextControlled).not.toBeNull();
      expect(nextControlled).not.toBe(currentControlled);
      successionPairs.push([currentControlled, nextControlled!]);
      controlledChain.push(nextControlled!);
      state = outcome.state;
      assertValid(state);
    }
    return { state, successions: successionPairs, hashes: controlledChain };
  }

  function fastForwardBase(seed: string): M5WorldState {
    let state = freshWorld(seed);
    const controlledId = state.politics.controlledCharacterId!;
    const sandbox = send(state, 'set_sandbox_settings', {
      actingCharacterId: controlledId, lifespanScaleBp: 1_000,
    }, 'cmd-lineage-sandbox');
    if (sandbox.result.status !== 'applied') throw new Error('sandbox failed');
    state = sandbox.state;
    for (let index = 0; index < 3; index += 1) {
      const birth = send(state, 'create_birth', birthPayload([controlledId]), `cmd-lineage-birth-${index}`);
      if (birth.result.status !== 'applied') throw new Error(`lineage birth failed: ${birth.result.status}`);
      state = birth.state;
    }
    return fastForwardToMonth(state, 100);
  }

  it('runs three successive control transfers on two seeds deterministically', () => {
    for (const seed of ['m5-lineage-seed-1', 'm5-lineage-seed-2']) {
      const first = runLineage(seed);
      const second = runLineage(seed);
      expect(first.hashes).toHaveLength(4);
      expect(new Set(first.hashes).size).toBe(4);
      expect(hashM5WorldState(second.state)).toBe(hashM5WorldState(first.state));
      expect(second.hashes).toEqual(first.hashes);
      const deathEvents = first.state.characters
        .filter((character) => first.hashes.slice(0, 3).includes(character.characterId))
        .map((character) => ({ cause: character.deathCause, status: character.status }));
      expect(deathEvents.every((death) => death.status === 'deceased' && death.cause === 'age')).toBe(true);
    }
  }, 120_000);
});
