import fc from 'fast-check';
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
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { m5CommandResultSchema, type M5CommandResult } from '../../src/simulation/core/m5Commands';
import {
  M5_MONTHLY_CLASS_CAPS,
  checkM5EventBudget,
  type M5BudgetClass,
  type M5BudgetEmission,
  type M5BudgetSource,
} from '../../src/simulation/core/m5Budget';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import {
  M5_DEFAULT_SANDBOX_SETTINGS,
  M5_ENGINE_VERSION,
  M5_EVENT_BUDGET_CLASSES,
  M5_EVENT_FORMAT_VERSION,
  M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M5_MONTH_EVENT_CAP,
  M5_MONTH_ZERO_ENVELOPE,
  M5_PUBLIC_COMMAND_CAP,
  M5_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M5_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M5_SCHEMA_VERSION,
  type M5ArchiveEvent,
  type M5WorldState,
  type M5WorldUpgradedEvent,
} from '../../src/simulation/core/m5Types';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { canonicalJson, hashCanonical, HASH_VERSION } from '../../src/simulation/core/hash';
import { ArchiveError, MAX_ARCHIVE_BYTES, SAVE_FORMAT, SAVE_FORMAT_VERSION } from '../../src/persistence/archive';
import {
  M5_ARCHIVE_CONTENT_VERSION,
  M5_DURABLE_HEADER_FORMAT_VERSION,
  M5_PORTABLE_HISTORY_FORMAT_VERSION,
  createM5DurableHeaderV4,
  createM5PortableArchive,
  computeM5MigrationId,
  computeM5SourceHistoryDigest,
  createM5PortableHistoryV4,
  m5DurableHeaderChecksum,
  m5PortableHistoryChecksum,
  parseM5PortableArchive,
  serializeM5PortableArchive,
  validateM5ArchiveState,
  validateM5DurableHeaderV4,
  validateM5PortableHistoryV4,
  type M5PortableArchive,
  type M5PortableHistoryV4,
  type M5DurableHeaderV4,
} from '../../src/persistence/m5Archive';
import {
  createM4Registry,
  m4Content,
} from '../../src/simulation/core/m4Content';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { parseM3PortableArchive } from '../../src/persistence/archive';
import { parsePortableArchive } from '../../src/persistence/archive';
import { parseM4PortableArchive } from '../../src/persistence/m4Archive';

const REGISTRY = createM5ContentRegistry();
const SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const HIDDEN_LEAF = 'shinobi-m1:location-hidden-leaf';
const RIVER_CROSSING = 'shinobi-m1:location-river-crossing';
const ARENA_P1 = 'shinobi-m4:arena-p1';
const BASIC_M5_TECHNIQUE = 'shinobi-m5:technique-01';
const OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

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

function groupSourceFor(budgetClass: M5BudgetClass, groupEvents: readonly M5ArchiveEvent[]): M5BudgetSource {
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
): { result: M5CommandResult; state: M5WorldState } {
  const command = {
    commandId,
    actorId: state.politics.controlledCharacterId!,
    expectedRevision: state.revision,
    kind,
    payload,
  };
  const outcome = executeM5Command(state, command, currentArchive(state));
  m5CommandResultSchema.parse(outcome.result);
  return outcome;
}

function advance(state: M5WorldState): M5WorldState {
  const outcome = advanceM5Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') {
    throw new Error(`month did not apply: ${outcome.result.status}`);
  }
  assertValid(outcome.state);
  return outcome.state;
}

function freshWorld(seed: string): M5WorldState {
  return createM5World({ seed, registry: REGISTRY });
}

function accountId(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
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

function combatPayload(allyId: string, opponentId: string) {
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
    interruptionPolicy: 'none',
  };
}

/**
 * Stages a valid month-2 world with sandbox settings, an active contract,
 * completed teaching projections (relationships, memories, mentor links),
 * a combat health projection and advanced history.
 */
function richWorld(seed = 'm5-archive-rich'): M5WorldState {
  let state = freshWorld(seed);
  const teaching = stageTeaching(state);
  state = send(teaching.state, 'start_teaching', {
    teacherId: teaching.teacherId,
    learnerId: teaching.learnerId,
    skillId: 'taijutsu',
  }, `${seed}-teaching`).state;
  const staged = structuredClone(state);
  const activity = staged.activities.find((candidate) => candidate.kind === 'teach')!;
  (activity as { remainingMonths: number }).remainingMonths = 1;
  assertValid(staged);
  state = advance(staged);
  const actorId = state.politics.controlledCharacterId!;
  state = send(state, 'set_sandbox_settings', {
    actingCharacterId: actorId,
    lifespanScaleBp: 2_500,
  }, `${seed}-sandbox`).state;
  state = send(state, 'create_contract', {
    actingCharacterId: actorId,
    issuerAccountId: accountId('shinobi-m3:settlement-s1', 'shinobi-m3:resource-currency'),
    objective: { kind: 'reach_province', targetProvinceId: RIVER_CROSSING },
    deadlineMonthIndex: 12,
    rewardResourceId: 'shinobi-m3:resource-currency',
    rewardQuantity: 1,
  }, `${seed}-contract`).state;
  const combat = stageCombat(state);
  const fought = send(combat.state, 'start_combat', combatPayload(combat.allyId, combat.opponentId), `${seed}-combat`);
  if (fought.result.status !== 'applied') throw new Error(`combat rejected: ${fought.result.status}`);
  state = advance(fought.state);
  assertValid(state);
  return state;
}

function budgetCounts(events: readonly M5ArchiveEvent[], monthIndex: number): Record<M5BudgetClass, number> {
  const counts = Object.fromEntries(
    (['initialization', 'migration', 'inherited_pipeline', 'economy_monthly', 'contract_monthly',
      'politics_monthly', 'public_command', 'combat', 'captivity', 'health_monthly',
      'clan_leadership', 'sandbox', 'player_action'] as const).map((budgetClass) => [budgetClass, 0]),
  ) as Record<M5BudgetClass, number>;
  for (const event of events) {
    if (event.monthIndex !== monthIndex || !('budgetClass' in event)) continue;
    counts[event.budgetClass as M5BudgetClass] += 1;
  }
  return counts;
}

function durableParts(
  state: M5WorldState,
  events: readonly M5ArchiveEvent[] = state.events,
): { readonly header: M5DurableHeaderV4; readonly history: M5PortableHistoryV4 } {
  const markerIndex = state.worldUpgradedSequence - state.archiveFloorSequence;
  const rawMarker = events[markerIndex];
  if (!rawMarker || rawMarker.type !== 'world_upgraded' || !('eventFormatVersion' in rawMarker)
    || rawMarker.eventFormatVersion !== M5_EVENT_FORMAT_VERSION) {
    throw new Error('fixture is missing its v5 world_upgraded marker');
  }
  const marker = rawMarker as M5WorldUpgradedEvent;
  const payload = marker.payload;
  const history = createM5PortableHistoryV4({
    formatVersion: M5_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: [...events] as M5ArchiveEvent[],
  });
  const header = createM5DurableHeaderV4({
    worldId: state.worldId,
    formatVersion: M5_DURABLE_HEADER_FORMAT_VERSION,
    engineVersion: M5_ENGINE_VERSION,
    schemaVersion: M5_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M5DurableHeaderV4['origin'],
    contentVersion: M5_ARCHIVE_CONTENT_VERSION,
    contentHash: state.content.hash,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    currentMonthIndex: state.clock.monthIndex,
    currentMonthEventCount: state.currentMonthEventCount,
    currentMonthBirthCount: state.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...state.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: state.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: budgetCounts(events, state.clock.monthIndex),
  });
  return { header, history };
}

function fixture(seed = 'm5-archive'): {
  readonly state: M5WorldState;
  readonly header: M5DurableHeaderV4;
  readonly history: M5PortableHistoryV4;
} {
  const state = freshWorld(seed);
  return { state, ...durableParts(state) };
}

function replaceChecksum<T extends { checksum: string }>(value: T): Omit<T, 'checksum'> {
  const body: Record<string, unknown> = { ...value };
  delete body.checksum;
  return body as Omit<T, 'checksum'>;
}

function sealHistory(body: Record<string, unknown>): M5PortableHistoryV4 {
  return {
    ...body,
    checksum: m5PortableHistoryChecksum(body as unknown as Omit<M5PortableHistoryV4, 'checksum'>),
  } as M5PortableHistoryV4;
}

function sealHeader(body: Record<string, unknown>): M5DurableHeaderV4 {
  return {
    ...body,
    checksum: m5DurableHeaderChecksum(body as unknown as Omit<M5DurableHeaderV4, 'checksum'>),
  } as M5DurableHeaderV4;
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error instanceof ArchiveError ? error.code : 'NOT_ARCHIVE_ERROR';
  }
}

/**
 * Builds a sealed M5 history whose copied source prefixes hold exact numbers of
 * valid v3 events within the monthly class caps, one or two months starting at
 * month 1, followed by the v5 world_upgraded marker in the last source month.
 */
function syntheticMigratedHistory(sourceMonthEventCounts: number | readonly number[]): M5PortableHistoryV4 {
  const sourceWorldId = 'world_0123456789ab';
  const targetWorldId = 'world_bbbbbbbbbbbb';
  const sourceContentHash = `sha256:${'c'.repeat(64)}`;
  const sourceEvents: Record<string, unknown>[] = [];
  const counts = typeof sourceMonthEventCounts === 'number' ? [sourceMonthEventCounts] : [...sourceMonthEventCounts];
  if (counts.length === 0) throw new Error('synthetic source history needs at least one month');
  const appendSourceMonth = (monthIndex: number, sourceMonthEventCount: number): void => {
    const monthlyId = monthIndex === 1 ? 'cmd_synthetic_monthly' : `cmd_synthetic_monthly_${monthIndex}`;
    const publicCommandPrefix = monthIndex === 1 ? 'cmd_synthetic_public_' : `cmd_synthetic_public_${monthIndex}_`;
    const pushSource = (event: Record<string, unknown>) => {
      const sequence = sourceEvents.length + 1;
      sourceEvents.push({
        eventFormatVersion: 3,
        id: formatSequenceId('evt', sequence),
        monthIndex,
        sequence,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        ...event,
      });
    };
    let remaining = sourceMonthEventCount;
    const inherited = Math.min(remaining, 642);
    remaining -= inherited;
    if (inherited > 0) {
      pushSource({
        budgetClass: 'inherited_pipeline',
        commandExecutionId: monthlyId,
        type: 'month_advanced',
        payload: { year: 1, month: 2, pulse: 0 },
      });
      for (let index = 1; index < inherited; index += 1) {
        pushSource({
          budgetClass: 'inherited_pipeline',
          commandExecutionId: monthlyId,
          type: 'legacy_focus_changed',
          payload: { previousId: null, currentId: null, reason: 'observer_selected' },
        });
      }
    }
    const contractMonthly = Math.min(remaining, 240);
    remaining -= contractMonthly;
    for (let index = 0; index < contractMonthly; index += 1) {
      pushSource({
        budgetClass: 'contract_monthly',
        commandExecutionId: monthlyId,
        type: 'contract_failed',
        payload: {
          contractId: 'contract_synthetic',
          outcome: 'failed',
          reason: 'deadline',
          settledAmount: 0,
          settledResourceId: 'shinobi-m3:resource-food',
          issuerAccountId: 'account_synthetic',
          recipientCharacterId: null,
          recipientAccountId: null,
        },
      });
    }
    const politicsMonthly = Math.min(remaining, 77);
    remaining -= politicsMonthly;
    for (let index = 0; index < politicsMonthly; index += 1) {
      pushSource({
        budgetClass: 'politics_monthly',
        commandExecutionId: monthlyId,
        type: 'office_vacated',
        payload: {
          officeId: 'shinobi-m3:office-authority-s1',
          previousHolderId: 'character_synthetic',
          reason: 'holder_death',
        },
      });
    }
    const publicCommand = Math.min(remaining, 315);
    remaining -= publicCommand;
    for (let index = 0; index < publicCommand; index += 1) {
      pushSource({
        budgetClass: 'public_command',
        commandExecutionId: `${publicCommandPrefix}${String(Math.floor(index / 5)).padStart(2, '0')}`,
        type: 'legacy_focus_changed',
        payload: { previousId: null, currentId: null, reason: 'observer_selected' },
      });
    }
    if (remaining !== 0) throw new Error(`unsupported synthetic source month size ${sourceMonthEventCount}`);
  };
  counts.forEach((count, index) => appendSourceMonth(index + 1, count));

  const sourceEventsTyped = sourceEvents as unknown as M5ArchiveEvent[];
  const sourceHistoryDigest = computeM5SourceHistoryDigest(1, 0, sourceEventsTyped);
  const migrationId = computeM5MigrationId(sourceWorldId, 1, 0, sourceHistoryDigest, sourceContentHash);
  const markerSequence = sourceEventsTyped.length + 1;
  const markerMonthIndex = counts.length;
  const marker = {
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: markerMonthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId,
      sourceEngineVersion: '0.5.0',
      sourceSchemaVersion: 5,
      sourceArchiveFloorSequence: 1,
      sourceLegacyEventsUnavailable: 0,
      sourceHistoryDigest,
      targetEngineVersion: M5_ENGINE_VERSION,
      targetSchemaVersion: M5_SCHEMA_VERSION,
      targetOrigin: `migrated:${migrationId}`,
      targetContentVersion: M5_ARCHIVE_CONTENT_VERSION,
      targetContentHash: sourceContentHash,
      migrationId,
    },
  };
  return sealHistory({
    formatVersion: M5_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: targetWorldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: markerSequence,
    archiveFloorSequence: 1,
    headSequence: markerSequence,
    legacyEventsUnavailable: 0,
    contractFactsStartSequence: 1,
    events: [...sourceEvents, marker],
  });
}

/** Extends a fresh month-0 history with valid v5 suffix events to 835 month events. */
function inflatedMonthZeroHistory(): M5PortableHistoryV4 {
  const { history } = fixture('m5-archive-month-zero-history');
  const baseEvents = [...history.events];
  const extra: Record<string, unknown>[] = [];
  const append = (event: Record<string, unknown>) => {
    const sequence = baseEvents.length + extra.length + 1;
    extra.push({
      eventFormatVersion: M5_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', sequence),
      monthIndex: 0,
      sequence,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      ...event,
    });
  };
  const initializationCount = baseEvents.filter((event) =>
    (event as { readonly budgetClass?: string }).budgetClass === 'initialization').length;
  for (let index = initializationCount; index < 512; index += 1) {
    const characterId = `character_bulk${String(index).padStart(4, '0')}`;
    append({
      budgetClass: 'initialization',
      commandExecutionId: null,
      type: 'character_initialized',
      participants: [{ kind: 'character', id: characterId }],
      payload: {
        characterId,
        templateId: 'shinobi-m5:character-01',
        clanId: null,
        officeMembershipOfficeIds: [],
        bloodlineId: null,
        professionId: null,
      },
    });
  }
  for (let index = 0; index < 320; index += 1) {
    append({
      budgetClass: 'public_command',
      commandExecutionId: `cmd_bulk_public_${String(Math.floor(index / 5)).padStart(2, '0')}`,
      type: 'legacy_focus_changed',
      payload: { previousId: null, currentId: null, reason: 'observer_selected' },
    });
  }
  const events = [...baseEvents, ...extra];
  return sealHistory({
    ...(replaceChecksum(history) as unknown as Record<string, unknown>),
    headSequence: events.length,
    events,
  });
}

function m4OfficeProvinces(): Record<string, string> {
  const registry = createM4Registry();
  const content = m4Content(registry);
  return Object.fromEntries(registry.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`M4 content lacks province for ${office.officeId}`);
    return [office.officeId, provinceId];
  }));
}

describe('M5 durable archive header, history and state', () => {
  it('[M5-PER-01] accepts a fresh M5 archive with mixed v3/v4/v5 history and reconciled counters', () => {
    const { state, header, history } = fixture('m5-archive-fresh');

    const validatedHeader = validateM5DurableHeaderV4(header);
    const validatedHistory = validateM5PortableHistoryV4(history, { header: validatedHeader });
    const validatedState = validateM5ArchiveState(state, validatedHistory, OPTIONS, validatedHeader);

    expect(validatedHeader.formatVersion).toBe(4);
    expect(validatedHeader.schemaVersion).toBe(M5_SCHEMA_VERSION);
    expect(validatedHeader.engineVersion).toBe(M5_ENGINE_VERSION);
    expect(validatedHeader.contentVersion).toBe(M5_ARCHIVE_CONTENT_VERSION);
    expect(validatedHistory.formatVersion).toBe(M5_PORTABLE_HISTORY_FORMAT_VERSION);
    expect(validatedState.worldId).toBe(state.worldId);

    const formats = validatedHistory.events.map((event) => 'eventFormatVersion' in event ? event.eventFormatVersion : 0);
    expect(new Set(formats)).toEqual(new Set([3, 4, 5]));
    const markers = validatedHistory.events.filter((event) => event.type === 'world_upgraded');
    expect(markers).toHaveLength(2);
    expect(markers[0]).toMatchObject({ eventFormatVersion: 4 });
    expect(markers[1]).toMatchObject({
      eventFormatVersion: 5,
      sequence: state.worldUpgradedSequence,
      budgetClass: 'migration',
      commandExecutionId: null,
    });
    expect(validatedHeader.currentMonthIndex).toBe(0);
    expect(validatedHeader.currentMonthEventCount).toBe(state.events.length);
    expect(validatedHeader.currentMonthBirthCount).toBe(0);
    expect(validatedHeader.currentMonthCommandExecutionIds).toEqual(state.currentMonthCommandExecutionIds);
    expect(validatedHeader.currentMonthCommandExecutionIds).toHaveLength(1);
    expect(validatedHeader.currentMonthCombatEncounterCount).toBe(0);
    expect(validatedHeader.currentMonthBudgetCounts).toEqual(budgetCounts(state.events, 0));
    expect(validatedHeader.currentMonthBudgetCounts.initialization).toBe(78);
    expect(validatedHeader.currentMonthBudgetCounts.migration).toBe(2);
    expect(validatedHeader.currentMonthBudgetCounts.public_command).toBe(1);
    expect(state.sandbox).toEqual(M5_DEFAULT_SANDBOX_SETTINGS);
  });

  it('[M5-PER-01] creates and parses a portable archive that round-trips state and history', () => {
    const { state, history } = fixture('m5-archive-portable');
    const archive = createM5PortableArchive(state, 1_700_000_000_000, history.events, OPTIONS);

    expect(archive.format).toBe(SAVE_FORMAT);
    expect(archive.formatVersion).toBe(SAVE_FORMAT_VERSION);
    expect(archive.engineVersion).toBe(M5_ENGINE_VERSION);
    expect(archive.contentManifestHash).toBe(state.content.hash);
    expect(archive.checksum).toBe(hashCanonical(state));
    expect(archive.state).toEqual(state);
    expect(archive.objectiveHistory.checksum).toBe(history.checksum);

    const text = serializeM5PortableArchive(archive);
    const parsed = parseM5PortableArchive(text, OPTIONS);
    expect(hashCanonical(parsed.state)).toBe(hashCanonical(state));
    expect(parsed.history.checksum).toBe(history.checksum);
    expect(hashCanonical(parsed.objectiveEvents)).toBe(hashCanonical(history.events));
  });

  it('[M5-PER-01] validates an advanced world with contracts, relationships, memories, health and sandbox state', () => {
    const state = richWorld('m5-archive-rich');
    expect(state.clock.monthIndex).toBe(2);
    expect(state.contracts).toHaveLength(1);
    expect(state.relationships.length).toBeGreaterThan(0);
    expect(state.memories.length).toBeGreaterThan(0);
    expect(state.mentorLinks.length).toBeGreaterThan(0);
    expect(state.completedTeachings.length).toBeGreaterThan(0);
    expect(state.sandbox.lifespanScaleBp).toBe(2_500);
    expect(Object.values(state.healthByCharacterId).some((health) => health.injuries.length > 0
      || health.vitality < 1_000)).toBe(true);

    const { header, history } = durableParts(state);
    const validatedHeader = validateM5DurableHeaderV4(header);
    const validatedHistory = validateM5PortableHistoryV4(history, { header: validatedHeader });
    const validatedState = validateM5ArchiveState(state, validatedHistory, OPTIONS, validatedHeader);
    expect(validatedState.clock.monthIndex).toBe(2);

    const archive = createM5PortableArchive(state, 1_700_000_000_000, validatedHistory.events, OPTIONS);
    const parsed = parseM5PortableArchive(serializeM5PortableArchive(archive), OPTIONS);
    expect(hashCanonical(parsed.state)).toBe(hashCanonical(state));
    expect(parsed.objectiveEvents).toHaveLength(validatedHistory.events.length);
  }, 120_000);

  it('[M5-PER-07] rejects tampered header and history checksums', () => {
    const { header, history } = fixture('m5-archive-checksums');
    const badHeader = { ...header, checksum: `sha256:${'0'.repeat(64)}` } as M5DurableHeaderV4;
    const badHistory = { ...history, checksum: `sha256:${'0'.repeat(64)}` } as M5PortableHistoryV4;

    expect(codeOf(() => validateM5DurableHeaderV4(badHeader))).toBe('IMPORT_CHECKSUM_MISMATCH');
    expect(codeOf(() => validateM5PortableHistoryV4(badHistory))).toBe('IMPORT_CHECKSUM_MISMATCH');
  });

  it('[M5-PER-08] rejects resealed metadata and counter mismatches', () => {
    const { state, header, history } = fixture('m5-archive-metadata');
    const headerBody = replaceChecksum(header);

    const headDrift = sealHeader({ ...headerBody, headSequence: header.headSequence + 1 });
    expect(() => validateM5PortableHistoryV4(history, { header: headDrift })).toThrow(/head|history|match/i);

    const digestBody = replaceChecksum(history) as unknown as Record<string, unknown>;
    const digestDrift = sealHistory({ ...digestBody, sourceHistoryDigest: 'f'.repeat(64) });
    expect(() => validateM5PortableHistoryV4(digestDrift)).toThrow(/digest|source/i);

    const countDrift = sealHeader({ ...headerBody, currentMonthEventCount: header.currentMonthEventCount + 1 });
    expect(() => validateM5PortableHistoryV4(history, { header: countDrift }))
      .toThrow(/event count|match/i);

    const budgetBody = {
      ...headerBody,
      currentMonthBudgetCounts: {
        ...header.currentMonthBudgetCounts,
        initialization: header.currentMonthBudgetCounts.initialization - 1,
        public_command: header.currentMonthBudgetCounts.public_command + 1,
      },
    };
    expect(() => validateM5PortableHistoryV4(history, { header: sealHeader(budgetBody) }))
      .toThrow(/budget|match/i);

    const stateCountTampered = structuredClone(state);
    stateCountTampered.currentMonthEventCount = state.currentMonthEventCount - 1;
    expect(() => validateM5ArchiveState(stateCountTampered, history, OPTIONS)).toThrow(ArchiveError);
  });

  it('[M5-PER-03] rejects a missing world_upgraded marker at the pinned sequence', () => {
    const { state, history } = fixture('m5-archive-missing-marker');
    const body = replaceChecksum(history) as unknown as Record<string, unknown>;
    const events = [...history.events];
    const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
    events[markerIndex] = events[markerIndex + 1]!;
    expect(() => validateM5PortableHistoryV4(sealHistory({ ...body, events }))).toThrow(ArchiveError);
    expect(() => validateM5ArchiveState(state, history, OPTIONS)).not.toThrow();
  });

  it('[M5-PER-04] rejects a duplicate v5 world_upgraded marker after the pinned sequence', () => {
    const { state, history } = fixture('m5-archive-duplicate-marker');
    const body = replaceChecksum(history) as unknown as Record<string, unknown>;
    const events = [...history.events];
    const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
    const marker = events[markerIndex]!;
    events.push({
      ...marker,
      sequence: state.eventSequence + 1,
      id: formatSequenceId('evt', state.eventSequence + 1),
    } as M5ArchiveEvent);
    expect(() => validateM5PortableHistoryV4(sealHistory({
      ...body,
      headSequence: state.eventSequence + 1,
      events,
    }))).toThrow(/world_upgraded|marker/i);
  });

  it('[M5-PER-05] rejects v5 events before the v5 marker and mismatched source version pairs', () => {
    const { history } = fixture('m5-archive-boundary');
    const body = replaceChecksum(history) as unknown as Record<string, unknown>;
    const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;

    const beforeMarker = [...history.events];
    const markerEvent = history.events[markerIndex]!;
    beforeMarker[0] = {
      ...markerEvent,
      sequence: 1,
      id: formatSequenceId('evt', 1),
    } as M5ArchiveEvent;
    expect(() => validateM5PortableHistoryV4(sealHistory({ ...body, events: beforeMarker })))
      .toThrow(/v5|marker|invalid/i);

    const marker = history.events[markerIndex] as M5WorldUpgradedEvent;
    const wrongPair = history.events.map((event, index) => index === markerIndex
      ? {
        ...marker,
        payload: { ...marker.payload, sourceEngineVersion: '0.5.0', sourceSchemaVersion: 5 },
      } as M5ArchiveEvent
      : event);
    expect(() => validateM5PortableHistoryV4(sealHistory({ ...body, events: wrongPair })))
      .toThrow(/source|pair|v4|marker/i);

    const v4MarkerIndex = history.events.findIndex((event) =>
      event.type === 'world_upgraded' && 'eventFormatVersion' in event && event.eventFormatVersion === 4);
    expect(v4MarkerIndex).toBeGreaterThanOrEqual(0);
    const v3AfterV4 = history.events.map((event, index) => index === markerIndex - 1
      ? history.events[0]!
      : event);
    expect(() => validateM5PortableHistoryV4(sealHistory({ ...body, events: v3AfterV4 })))
      .toThrow(ArchiveError);
  });

  it('[M5-PER-12] rejects unknown fields and wrong frozen versions', () => {
    const { header, history } = fixture('m5-archive-strict');
    expect(() => validateM5DurableHeaderV4({ ...header, extra: true })).toThrow(/invalid/i);
    expect(() => validateM5PortableHistoryV4({ ...history, extra: true })).toThrow(/invalid/i);
    expect(() => validateM5DurableHeaderV4({ ...header, formatVersion: 3 })).toThrow(/invalid/i);
    expect(() => validateM5DurableHeaderV4({ ...header, engineVersion: '0.6.0' })).toThrow(/invalid/i);
    expect(() => validateM5PortableHistoryV4({ ...history, formatVersion: 3 })).toThrow(/invalid/i);
  });

  it('[M5-PER-13] rejects forged header class counts and state counters at exact caps', () => {
    const { header } = fixture('m5-archive-budget');
    const body = replaceChecksum(header);
    const forged = sealHeader({
      ...body,
      currentMonthBudgetCounts: {
        ...header.currentMonthBudgetCounts,
        public_command: 321,
      },
    });
    expect(() => validateM5DurableHeaderV4(forged)).toThrow(/public_command|cap|budget/i);

    const forgedCombat = sealHeader({
      ...body,
      currentMonthBudgetCounts: {
        ...header.currentMonthBudgetCounts,
        combat: 23,
      },
    });
    expect(() => validateM5DurableHeaderV4(forgedCombat)).toThrow(/combat|cap|budget/i);
  });

  it('[M5-PER-13] enforces the 832 month-0 header envelope and the 1,850 cap for later months', () => {
    const { header } = fixture('m5-archive-month-zero-envelope');
    const body = replaceChecksum(header);
    const overEnvelope = sealHeader({
      ...body,
      currentMonthBudgetCounts: {
        initialization: 512,
        migration: 2,
        inherited_pipeline: 0,
        economy_monthly: 0,
        contract_monthly: 0,
        politics_monthly: 0,
        public_command: 320,
        combat: 0,
        captivity: 0,
        health_monthly: 0,
        clan_leadership: 0,
        sandbox: 64,
        player_action: 64,
      },
    });
    expect(() => validateM5DurableHeaderV4(overEnvelope)).toThrow(/budget|total|cap|exceed/i);
    expect(() => createM5DurableHeaderV4(replaceChecksum(overEnvelope))).toThrow(ArchiveError);

    const atEnvelopeBody = {
      ...body,
      currentMonthBudgetCounts: {
        ...header.currentMonthBudgetCounts,
        initialization: 512,
        migration: 2,
        public_command: 254,
        sandbox: 64,
        player_action: 0,
      },
    };
    const atEnvelope = sealHeader(atEnvelopeBody);
    expect(validateM5DurableHeaderV4(atEnvelope).currentMonthBudgetCounts).toEqual(atEnvelopeBody.currentMonthBudgetCounts);
    expect(createM5DurableHeaderV4(replaceChecksum(atEnvelope)).checksum).toBe(atEnvelope.checksum);

    const monthOne = sealHeader({
      ...body,
      currentMonthIndex: 1,
      currentMonthBudgetCounts: {
        ...header.currentMonthBudgetCounts,
        initialization: 0,
        migration: 2,
        inherited_pipeline: 642,
        economy_monthly: 1,
        contract_monthly: 240,
        politics_monthly: 77,
        public_command: 0,
        sandbox: 0,
        player_action: 0,
      },
    });
    expect(validateM5DurableHeaderV4(monthOne).currentMonthIndex).toBe(1);
  });

  it('[M5-PER-13] property: enforces the month-0 header envelope and later-month cap on generated class-count vectors', () => {
    const { header } = fixture('m5-archive-month-zero-envelope-property');
    const body = replaceChecksum(header);
    const monthZeroClasses: readonly M5BudgetClass[] = [
      'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
    ];
    const classCap = (budgetClass: M5BudgetClass, monthIndex: number, hasEncounter: boolean): number => {
      if (budgetClass === 'public_command') {
        if (monthIndex === 0) return M5_PUBLIC_COMMAND_MONTH_ZERO_CAP;
        return hasEncounter ? M5_PUBLIC_COMMAND_ENCOUNTER_CAP : M5_PUBLIC_COMMAND_CAP;
      }
      return M5_MONTHLY_CLASS_CAPS[budgetClass];
    };
    const buildCounts = (
      monthIndex: number,
      hasEncounter: boolean,
      overEnvelope: boolean,
      weights: readonly number[],
    ): { readonly counts: Record<M5BudgetClass, number>; readonly total: number } => {
      const classes = monthIndex === 0 ? monthZeroClasses : M5_EVENT_BUDGET_CLASSES;
      const caps = classes.map((budgetClass) => classCap(budgetClass, monthIndex, hasEncounter));
      const capTotal = caps.reduce((sum, cap) => sum + cap, 0);
      const limit = monthIndex === 0 ? M5_MONTH_ZERO_ENVELOPE : M5_MONTH_EVENT_CAP;
      const span = capTotal - limit;
      if (span <= 0) throw new Error(`header budget caps ${capTotal} do not exceed limit ${limit}`);
      const anchor = weights[0] ?? 0;
      const total = overEnvelope ? limit + 1 + (anchor % span) : anchor % (limit + 1);
      const weightSum = weights.slice(0, classes.length).reduce((sum, weight) => sum + weight, 0) || 1;
      const allocated = classes.map((_, index) => {
        const weight = weights[index] ?? 0;
        return Math.min(caps[index]!, Math.floor((total * weight) / weightSum));
      });
      let remainder = total - allocated.reduce((sum, count) => sum + count, 0);
      let cursor = 0;
      while (remainder > 0) {
        if (allocated[cursor]! < caps[cursor]!) {
          allocated[cursor]! += 1;
          remainder -= 1;
        }
        cursor = (cursor + 1) % classes.length;
      }
      const counts = Object.fromEntries(
        M5_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
      ) as Record<M5BudgetClass, number>;
      classes.forEach((budgetClass, index) => {
        counts[budgetClass] = allocated[index]!;
      });
      return { counts, total };
    };
    const headerBudgetArb = fc.tuple(
      fc.constantFrom(0, 1, 2),
      fc.constantFrom(0, 1),
      fc.boolean(),
      fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 13, maxLength: 13 }),
    ).map(([monthIndex, encounter, overEnvelope, weights]) => ({
      monthIndex,
      encounter,
      ...buildCounts(monthIndex, encounter > 0, overEnvelope, weights),
    }));
    let monthZeroOverRejected = 0;
    let monthZeroUnderAccepted = 0;
    let laterMonthOverRejected = 0;
    let laterMonthUnderAccepted = 0;
    fc.assert(fc.property(headerBudgetArb, ({ monthIndex, encounter, counts, total }) => {
      const limit = monthIndex === 0 ? M5_MONTH_ZERO_ENVELOPE : M5_MONTH_EVENT_CAP;
      const candidate = sealHeader({
        ...body,
        currentMonthIndex: monthIndex,
        currentMonthCombatEncounterCount: encounter,
        currentMonthBudgetCounts: counts,
      });
      if (total <= limit) {
        expect(validateM5DurableHeaderV4(candidate).currentMonthBudgetCounts).toEqual(counts);
        expect(createM5DurableHeaderV4(replaceChecksum(candidate)).checksum).toBe(candidate.checksum);
        if (monthIndex === 0) monthZeroUnderAccepted += 1;
        else laterMonthUnderAccepted += 1;
      } else {
        expect(() => validateM5DurableHeaderV4(candidate))
          .toThrow(/budget total .* exceeds the .* cap/i);
        expect(() => createM5DurableHeaderV4(replaceChecksum(candidate))).toThrow(ArchiveError);
        if (monthIndex === 0) monthZeroOverRejected += 1;
        else laterMonthOverRejected += 1;
      }
    }), { seed: 20261216, numRuns: 8 });
    expect(monthZeroOverRejected).toBeGreaterThan(0);
    expect(monthZeroUnderAccepted).toBeGreaterThan(0);
    expect(laterMonthOverRejected).toBeGreaterThan(0);
    expect(laterMonthUnderAccepted).toBeGreaterThan(0);
  });

  it('[M5-PER-03] caps copied source-month history at 1,200 source events per month', () => {
    const boundary = syntheticMigratedHistory(M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS);
    const validated = validateM5PortableHistoryV4(boundary);
    expect(validated.events.filter((event) => event.sequence < boundary.worldUpgradedSequence))
      .toHaveLength(M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS);

    const over = syntheticMigratedHistory(M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS + 1);
    expect(codeOf(() => validateM5PortableHistoryV4(over))).toBe('IMPORT_INVALID_STATE');
  });

  it('[M5-PER-03] property: caps copied source-month history at 1,200 source events per generated month', () => {
    const monthCountArb = fc.oneof(
      fc.constant(0),
      fc.integer({ min: 0, max: 64 }),
      fc.integer({ min: 1_100, max: M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS - 1 }),
      fc.constant(M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS),
      fc.constant(M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS + 1),
      fc.integer({ min: M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS + 1, max: 1_274 }),
    );
    const generatedMonthsArb = fc.oneof(
      monthCountArb.map((count) => [count] as const),
      fc.tuple(monthCountArb, monthCountArb).map(([first, second]) => [first, second] as const),
    );
    let accepted = 0;
    let rejected = 0;
    let small = 0;
    let nearCap = 0;
    let overCap = 0;
    let twoMonths = 0;
    fc.assert(fc.property(generatedMonthsArb, (counts) => {
      for (const count of counts) {
        if (count <= 64) small += 1;
        else if (count <= M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS) nearCap += 1;
        else overCap += 1;
      }
      if (counts.length === 2) twoMonths += 1;
      const history = syntheticMigratedHistory(counts);
      if (counts.some((count) => count > M5_MAX_MIGRATION_SOURCE_MONTH_EVENTS)) {
        expect(codeOf(() => validateM5PortableHistoryV4(history))).toBe('IMPORT_INVALID_STATE');
        rejected += 1;
      } else {
        const validated = validateM5PortableHistoryV4(history);
        const sourceEvents = validated.events.filter((event) => event.sequence < validated.worldUpgradedSequence);
        expect(sourceEvents).toHaveLength(counts.reduce((sum, count) => sum + count, 0));
        accepted += 1;
      }
    }), { seed: 20261216, numRuns: 8 });
    expect(accepted).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(0);
    expect(small).toBeGreaterThan(0);
    expect(nearCap).toBeGreaterThan(0);
    expect(overCap).toBeGreaterThan(0);
    expect(twoMonths).toBeGreaterThan(0);
  });

  it('[M5-PER-03] enforces the 832 month-0 envelope on complete history validation', () => {
    const history = inflatedMonthZeroHistory();
    expect(history.events.filter((event) => event.monthIndex === 0)).toHaveLength(835);
    expect(codeOf(() => validateM5PortableHistoryV4(history))).toBe('IMPORT_INVALID_STATE');
  });

  it('[M5-PER-03] rejects unresolved causal references and duplicate event sequences', () => {
    const state = richWorld('m5-archive-causal');
    const { header, history } = durableParts(state);
    const body = replaceChecksum(history) as unknown as Record<string, unknown>;
    const monthOneEventIndex = history.events.findIndex((event) => event.monthIndex === 1
      && event.type === 'month_advanced');
    expect(monthOneEventIndex).toBeGreaterThanOrEqual(0);
    const events = history.events.map((event, index) => index === monthOneEventIndex
      ? { ...event, causalRefs: ['evt_zzzzzz'] } as M5ArchiveEvent
      : event);
    expect(() => validateM5PortableHistoryV4(sealHistory({ ...body, events }), { header }))
      .toThrow(/causal/i);

    const gapped = history.events.filter((_, index) => index !== monthOneEventIndex);
    expect(() => validateM5PortableHistoryV4(sealHistory({ ...body, events: gapped }), { header }))
      .toThrow(/contiguous|needs|range/i);

    fc.assert(fc.property(fc.integer({ min: 0, max: history.events.length - 1 }), (gapIndex) => {
      const withGap = history.events.filter((_, index) => index !== gapIndex);
      expect(() => validateM5PortableHistoryV4(sealHistory({ ...body, events: withGap }), { header }))
        .toThrow(ArchiveError);
    }), { numRuns: 6 });
  }, 120_000);

  it('[M5-PER-03] rejects illegal state projection references and tampered health projections', () => {
    const state = richWorld('m5-archive-projection');
    const { history } = durableParts(state);
    const text = serializeM5PortableArchive(createM5PortableArchive(state, 1_700_000_000_000, history.events, OPTIONS));
    const archive = JSON.parse(text) as unknown as { state: M5WorldState; checksum: string };

    const badMemory = structuredClone(archive);
    const owner = badMemory.state.characters[0]!.characterId;
    badMemory.state.memories.push({
      ownerId: owner,
      eventId: formatSequenceId('evt', 999_999),
      salience: 2_500,
      confidence: 10_000,
      recordedMonthIndex: 0,
    });
    badMemory.checksum = hashCanonical(badMemory.state);
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(badMemory), OPTIONS))).toBe('IMPORT_INVALID_STATE');

    const badRelationship = structuredClone(archive);
    const [first, second] = badRelationship.state.characters;
    badRelationship.state.relationships.push({
      fromId: first!.characterId,
      toId: second!.characterId,
      trust: 100,
      affection: 0,
      fear: 0,
      obligation: 0,
      rivalry: 0,
      updatedMonthIndex: 0,
      lastEventId: formatSequenceId('evt', 999_998),
    });
    badRelationship.checksum = hashCanonical(badRelationship.state);
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(badRelationship), OPTIONS))).toBe('IMPORT_INVALID_STATE');

    const badHealth = structuredClone(archive);
    const victim = Object.keys(badHealth.state.healthByCharacterId)[0]!;
    badHealth.state.healthByCharacterId[victim]!.vitality = 900;
    badHealth.checksum = hashCanonical(badHealth.state);
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(badHealth), OPTIONS))).toBe('IMPORT_INVALID_STATE');
  }, 120_000);

  it('[M5-PER-03] rejects tampered, truncated and version-changed portable imports', () => {
    const { state, history } = fixture('m5-archive-corrupt');
    const text = serializeM5PortableArchive(createM5PortableArchive(state, 1_700_000_000_000, history.events, OPTIONS));
    const archive = JSON.parse(text) as unknown as {
      engineVersion: string;
      checksum: string;
      state: M5WorldState;
      objectiveHistory: M5PortableHistoryV4;
    };

    const badOuterChecksum = { ...archive, checksum: `sha256:${'0'.repeat(64)}` };
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(badOuterChecksum), OPTIONS)))
      .toBe('IMPORT_CHECKSUM_MISMATCH');

    const badHistoryChecksum = {
      ...archive,
      objectiveHistory: { ...archive.objectiveHistory, checksum: `sha256:${'0'.repeat(64)}` },
    };
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(badHistoryChecksum), OPTIONS)))
      .toBe('IMPORT_CHECKSUM_MISMATCH');

    expect(codeOf(() => parseM5PortableArchive(text.slice(0, Math.floor(text.length / 2)), OPTIONS)))
      .toBe('IMPORT_INVALID_JSON');

    const wrongEngine = { ...archive, engineVersion: '0.6.0' };
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(wrongEngine), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');

    const wrongStateVersion = {
      ...archive,
      state: { ...archive.state, schemaVersion: 6 },
    };
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(wrongStateVersion), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');

    const wrongHistoryVersion = {
      ...archive,
      objectiveHistory: { ...archive.objectiveHistory, formatVersion: 3 },
    };
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(wrongHistoryVersion), OPTIONS)))
      .toBe('IMPORT_INCOMPATIBLE');

    const illegalState = structuredClone(archive);
    (illegalState.state.characters[0] as { bloodlineId: string }).bloodlineId = 'shinobi-m5:unknown';
    illegalState.checksum = hashCanonical(illegalState.state);
    expect(codeOf(() => parseM5PortableArchive(JSON.stringify(illegalState), OPTIONS)))
      .toBe('IMPORT_INVALID_STATE');

    expect(() => parseM5PortableArchive(JSON.stringify({
      ...archive,
      state: { ...archive.state, unexpectedField: true },
    }), OPTIONS)).toThrow(ArchiveError);
  });

  it('[M5-PER-03] frozen M2, M3 and M4 readers reject an M5 portable archive', () => {
    const { state, history } = fixture('m5-archive-frozen-rejects');
    const text = serializeM5PortableArchive(createM5PortableArchive(state, 1_700_000_000_000, history.events, OPTIONS));

    expect(() => parsePortableArchive(text)).toThrow(ArchiveError);
    expect(() => parseM3PortableArchive(text, createM3MapRegistry())).toThrow(ArchiveError);
    expect(() => parseM4PortableArchive(text, { officeProvinceById: m4OfficeProvinces() })).toThrow(ArchiveError);
  });

  it('[M5-PER-13] refuses portable export above the exact 8 MiB boundary without mutation', () => {
    const source = {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      hashAlgorithm: HASH_VERSION,
      engineVersion: M5_ENGINE_VERSION,
      contentManifestHash: `sha256:${'a'.repeat(64)}`,
      checksum: `sha256:${'b'.repeat(64)}`,
      exportedAtEpochMs: 0,
      state: {},
      objectiveHistory: {},
      padding: '',
    } as unknown as M5PortableArchive;
    const baseBytes = new TextEncoder().encode(JSON.stringify(source)).byteLength;
    const exact = {
      ...source,
      padding: 'x'.repeat(MAX_ARCHIVE_BYTES - baseBytes),
    } as unknown as M5PortableArchive;
    const exactText = serializeM5PortableArchive(exact);
    expect(new TextEncoder().encode(exactText).byteLength).toBe(MAX_ARCHIVE_BYTES);

    const over = { ...exact, padding: `${(exact as unknown as { padding: string }).padding}x` };
    const before = JSON.stringify(over);
    expect(codeOf(() => serializeM5PortableArchive(over))).toBe('EXPORT_TOO_LARGE');
    expect(JSON.stringify(over)).toBe(before);
  });

  it('[M5-PER-14] enforces the 8 MiB import boundary before JSON parsing', () => {
    const { state, history } = fixture('m5-archive-import-limit');
    const text = serializeM5PortableArchive(createM5PortableArchive(state, 1_700_000_000_000, history.events, OPTIONS));
    const bytes = new TextEncoder().encode(text).byteLength;
    const exact = `${text}${' '.repeat(MAX_ARCHIVE_BYTES - bytes)}`;
    expect(new TextEncoder().encode(exact).byteLength).toBe(MAX_ARCHIVE_BYTES);
    expect(() => parseM5PortableArchive(exact, OPTIONS)).not.toThrow();

    expect(codeOf(() => parseM5PortableArchive(`${exact} `, OPTIONS))).toBe('IMPORT_TOO_LARGE');
    expect(codeOf(() => parseM5PortableArchive('x'.repeat(MAX_ARCHIVE_BYTES + 1), OPTIONS)))
      .toBe('IMPORT_TOO_LARGE');
  });

  it('[M5-PER-08] recomputes month-0 budget counts and recognizes the migration envelope', () => {
    const { state, history } = fixture('m5-archive-migration-envelope');
    const budget = checkM5EventBudget({
      monthIndex: 0,
      historyComplete: true,
      unclassifiedLegacyEvents: currentArchive(state).budget.unclassifiedLegacyEvents,
      emissions: currentArchive(state).budget.emissions,
    });
    expect(budget).toEqual({ ok: true });
    expect(history.events[history.worldUpgradedSequence - 1]).toBeDefined();
    expect(canonicalJson(budget)).toBe(canonicalJson({ ok: true }));
    const stateHash = hashM5WorldState(state);
    expect(hashCanonical(state)).toBe(stateHash);
  });
});
