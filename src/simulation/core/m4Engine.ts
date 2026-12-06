import { MAX_MONTH_INDEX, monthIndexToCalendar } from './clock';
import { hashCanonical } from './hash';
import {
  compareStableIds,
  deriveStableId,
  formatSequenceId,
} from './ids';
import {
  M4_MONTH_EVENT_CAP,
  checkM4EventBudget,
  type M4BudgetClass,
  type M4BudgetEmission,
  type M4BudgetSource,
} from './m4Budget';
import {
  m4CommandSchema,
  type M4CommandResult,
  type M4PublicCommand,
  type M4RejectionCode,
} from './m4Commands';
import { m4Content, type M4Content } from './m4Content';
import { createM4WorldStateSchema, type M4WorldState } from './m4State';
import { m4ArchiveEventSchema, M4_MAX_EVENTS, type M4ArchiveEvent } from './m4Types';
import { checkM3LedgerDetailSuffixBudget, checkM3LedgerMonthBudget } from './m3Budget';
import { findContentRegistry } from './registry';
import { RngStreams } from './rng';
import {
  MAX_COMMAND_LOG,
  actorIdSchema,
  eventIdSchema,
  type ActorId,
  type CommandId,
  type M3EntityRef,
  type M3WorldState,
  type WorldEvent,
  type WorldState,
} from './types';
import {
  applyEconomyOperations,
  settleEconomyMonth,
  type MonthlySettlementContent,
} from '../economy';
import {
  completeM3BoundGoal,
  progressM1Activities,
  resolveM1Mortality,
  runM1IdleDecisions,
  type MonthlyEventInput,
} from '../characters/monthly';
import {
  aggregateInjury,
  effectiveAttribute,
  escapeResult,
  recoverHealth,
  releaseCaptive,
  type HealthState,
  type Injury,
} from '../health/health';
import { authorizePoliticsCommand, derivePoliticsAuthority, officeScopedPermissions } from '../politics/authority';
import { politicsParticipants } from '../politics/events';
import { resolvePoliticsMonth } from '../politics/monthly';
import {
  acceptContract,
  applyContractDeliveryEffect,
  cancelContract,
  createContract,
  prepareContractDelivery,
  selectNpcContractCandidate,
  settleContract,
  startContractTravel,
} from '../contracts';
import { findRoute } from '../travel/pathfinding';
import { resolveCombat } from '../combat/resolver';
import type { CombatCharacter, CombatContent, CombatOperations } from '../combat/types';
import type { Character } from './types';
import type { M3ArchivedContractFacts } from '../../persistence/m3Store';

const PULSE_STREAM = 'world.pulse';
const ESCAPE_STREAM = 'captivity.escape';
/** Pinned M4 NPC fallback strategy from the immutable content pack. */
const BASIC_STRATEGY_ID = 'shinobi-m4:strategy-basic-aggressor';

export interface M4ArchiveBudgetContext {
  readonly worldId: string;
  readonly headRevision: number;
  readonly contractFactsById?: Readonly<Record<string, M3ArchivedContractFacts>>;
  readonly budget: {
    readonly monthIndex: number;
    readonly targetMonthStatus: 'current' | 'next';
    readonly unclassifiedLegacyEvents: number;
    readonly emissions: readonly M4BudgetEmission[];
    readonly activeContractIdsAtMonthEntry: readonly string[];
    readonly ledgerEntryCount: number;
    readonly retainedLedgerSuffixCount: number;
  };
}

export interface M4CommandOutcome {
  readonly result: M4CommandResult;
  readonly state: M4WorldState;
}

export type M4MonthlyOutcome =
  | {
    readonly result: {
      readonly status: 'applied';
      readonly monthIndex: number;
      readonly revision: number;
      readonly events: M4ArchiveEvent[];
    };
    readonly state: M4WorldState;
  }
  | {
    readonly result: {
      readonly status: 'interrupted';
      readonly monthIndex: number;
      readonly revision: number;
      readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED';
      readonly eventId: string;
      readonly events: M4ArchiveEvent[];
    };
    readonly state: M4WorldState;
  }
  | {
    readonly result: {
      readonly status: 'rejected';
      readonly monthIndex: number;
      readonly revision: number;
      readonly code: M4RejectionCode;
      readonly message: string;
    };
    readonly state: M4WorldState;
  };

interface M4EventDraft {
  readonly type: string;
  readonly budgetClass: M4BudgetClass;
  readonly participants: readonly M3EntityRef[];
  readonly payload: object;
  readonly causalRefs?: readonly string[];
  readonly contractId?: string;
  readonly settlementId?: string;
}

interface DeathRecord {
  readonly characterId: string;
  readonly cancelledGoalIds: readonly string[];
  readonly endedActivityIds: readonly string[];
  readonly wasFocused: boolean;
}

class M4MonthFailure extends Error {
  constructor(readonly code: M4RejectionCode, message: string) {
    super(message);
  }
}

function formatIssues(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  return issues
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function commandIdOf(input: unknown): string {
  if (typeof input === 'object' && input !== null && 'commandId' in input) {
    const value = (input as { commandId: unknown }).commandId;
    if (typeof value === 'string') return value;
  }
  return 'invalid';
}

function characterRef(id: string): M3EntityRef {
  return { kind: 'character', id };
}

function rejectM4(
  state: M4WorldState,
  commandId: string,
  code: M4RejectionCode,
  message: string,
): M4CommandOutcome {
  return { result: { status: 'rejected', commandId: commandId as CommandId, revision: state.revision, code, message }, state };
}

function actingCharacterIdOf(command: M4PublicCommand): string {
  switch (command.kind) {
    case 'start_combat':
    case 'attempt_escape':
    case 'release_captive':
      return command.actorId;
    default:
      return command.payload.actingCharacterId;
  }
}

function officeProvinceOverlay(
  state: M4WorldState,
  content: M4Content,
): Record<string, string> {
  const overlay: Record<string, string> = {};
  for (const office of state.politics.offices) {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId !== null) overlay[office.officeId] = provinceId;
  }
  return overlay;
}

function appendM4Event(
  state: M4WorldState,
  input: M4EventDraft,
  commandExecutionId: string,
): M4ArchiveEvent {
  const sequence = state.eventSequence + 1;
  const event = m4ArchiveEventSchema.parse({
    ...input,
    eventFormatVersion: 4,
    id: eventIdSchema.parse(formatSequenceId('evt', sequence)),
    monthIndex: state.clock.monthIndex,
    sequence,
    participants: politicsParticipants(...input.participants),
    causalRefs: input.causalRefs ?? [],
    visibility: 'objective',
    commandExecutionId: input.budgetClass === 'initialization' || input.budgetClass === 'migration'
      ? null
      : commandExecutionId,
  }) as M4ArchiveEvent;
  state.eventSequence = sequence;
  state.events.push(event);
  if (state.events.length > M4_MAX_EVENTS) {
    state.events.shift();
    state.diagnostics.eventsDropped += 1;
  }
  return event;
}

function rebuildCurrentMonthCounters(draft: M4WorldState): void {
  const current = draft.events.filter((event) => event.monthIndex === draft.clock.monthIndex);
  draft.currentMonthEventCount = Math.min(current.length, M4_MONTH_EVENT_CAP);
  draft.currentMonthCommandExecutionIds = [...new Set(current.flatMap((event) =>
    'commandExecutionId' in event && event.commandExecutionId !== null
      ? [event.commandExecutionId]
      : []))].sort(compareStableIds) as CommandId[];
  draft.currentMonthCombatEncounterCount = current
    .filter((event) => event.type === 'combat_encounter_started').length;
}

function deathRecord(state: M4WorldState, characterId: string): DeathRecord {
  return {
    characterId,
    cancelledGoalIds: state.goals
      .filter((goal) => goal.actorId === characterId && goal.status === 'open')
      .map((goal) => goal.goalId)
      .sort(compareStableIds),
    endedActivityIds: state.activities
      .filter((activity) => activity.actorId === characterId)
      .map((activity) => activity.activityId)
      .sort(compareStableIds),
    wasFocused: state.focusCharacterId === characterId,
  };
}

function deathEventDraft(record: DeathRecord, monthIndex: number, cause: 'age' | 'combat'): M4EventDraft {
  return {
    type: 'character_died',
    budgetClass: 'inherited_pipeline',
    participants: [characterRef(record.characterId)],
    payload: {
      characterId: record.characterId,
      deathMonthIndex: monthIndex,
      cause,
      cancelledGoalIds: [...record.cancelledGoalIds],
      endedActivityIds: [...record.endedActivityIds],
      wasFocused: record.wasFocused,
    },
  };
}

function applyDeath(draft: M4WorldState, record: DeathRecord, cause: 'age' | 'combat'): void {
  const character = draft.characters.find((candidate) => candidate.characterId === record.characterId);
  if (!character) return;
  const health = draft.healthByCharacterId[record.characterId];
  if (health) {
    health.vitality = 0;
    health.energy = 0;
    health.injuries = [];
    health.captivity = null;
  }
  for (const goal of draft.goals) {
    if (goal.actorId === record.characterId && goal.status === 'open') goal.status = 'cancelled';
  }
  draft.activities = draft.activities.filter((activity) => activity.actorId !== record.characterId);
  character.activeActivityId = null;
  character.goalIds = [];
  character.status = 'deceased';
  character.deathMonthIndex = draft.clock.monthIndex;
  character.deathCause = cause;
  if (draft.focusCharacterId === record.characterId) draft.focusCharacterId = null;
  if (draft.politics.controlledCharacterId === record.characterId) {
    draft.politics.controlledCharacterId = null;
  }
}

function applyCombatOperations(
  draft: M4WorldState,
  operations: CombatOperations,
  deaths: readonly DeathRecord[],
): void {
  for (const update of operations.vitalityEnergy) {
    const health = draft.healthByCharacterId[update.characterId];
    if (!health) continue;
    health.vitality = update.vitality;
    health.energy = update.energy;
  }
  for (const injury of operations.injuries) {
    const health = draft.healthByCharacterId[injury.characterId];
    if (!health) continue;
    const aggregated = aggregateInjury(
      health.injuries as unknown as Injury[],
      {
        area: injury.area,
        level: injury.level,
        remainingRecoveryMonths: injury.recoveryMonths,
      },
    );
    // The M4 state schema orders injuries by stable area ID; the health
    // module keeps its own legacy order, so re-sort before staging.
    health.injuries = [...aggregated].sort((left, right) =>
      compareStableIds(left.area, right.area)) as M4WorldState['healthByCharacterId'][string]['injuries'];
  }
  for (const capture of operations.captures) {
    const health = draft.healthByCharacterId[capture.captiveCharacterId];
    if (!health) continue;
    health.captivity = {
      captorCharacterId: capture.captorCharacterId as ActorId,
      capturedMonthIndex: capture.capturedMonthIndex,
    };
  }
  for (const release of operations.releases) {
    const health = draft.healthByCharacterId[release.captiveCharacterId];
    if (!health?.captivity) continue;
    draft.healthByCharacterId[release.captiveCharacterId] = releaseCaptive(
      health as unknown as HealthState,
      release.reason,
      draft.clock.monthIndex,
    ).state as unknown as M4WorldState['healthByCharacterId'][string];
  }
  for (const record of deaths) applyDeath(draft, record, 'combat');
}

type M4Delegation = M4WorldState['politics']['delegations'][number];

function delegationEventDraft(
  type: 'delegation_granted' | 'delegation_revoked',
  delegation: M4Delegation,
  reason?: 'explicit' | 'death' | 'expiry',
): M4EventDraft {
  const payload = {
    delegationId: delegation.delegationId,
    officeId: delegation.officeId,
    grantorId: delegation.grantorId,
    delegateId: delegation.delegateId,
    permissions: [...delegation.permissions],
    expiresMonthIndex: delegation.expiresMonthIndex,
    ...(reason === undefined ? {} : { reason }),
  };
  return {
    type,
    budgetClass: type === 'delegation_granted' || reason === 'explicit' ? 'public_command' : 'politics_monthly',
    participants: politicsParticipants(
      { kind: 'office', id: delegation.officeId },
      { kind: 'character', id: delegation.grantorId },
      { kind: 'character', id: delegation.delegateId },
      { kind: 'delegation', id: delegation.delegationId },
    ),
    payload,
  };
}

type DelegationResult =
  | { readonly ok: true; readonly politics: M4WorldState['politics']; readonly events: M4EventDraft[] }
  | { readonly ok: false; readonly code: M4RejectionCode };

function setM4Delegation(
  input: {
    readonly politics: M4WorldState['politics'];
    readonly characters: M4WorldState['characters'];
    readonly monthIndex: number;
    readonly actingCharacterId: ActorId;
    readonly officeId: string;
    readonly delegateId: ActorId;
    readonly permissions: readonly string[];
    readonly expiresMonthIndex: number | null;
  },
  officeProvinceById: Readonly<Record<string, string>>,
): DelegationResult {
  const authorization = authorizePoliticsCommand({
    politics: input.politics,
    characters: input.characters,
    actingCharacterId: input.actingCharacterId,
    monthIndex: input.monthIndex,
    mode: 'public',
  });
  if (!authorization.ok) return authorization;

  const office = input.politics.offices.find((candidate) => candidate.officeId === input.officeId);
  if (!office || office.holderId !== input.actingCharacterId) {
    return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  }
  const delegate = input.characters.find((character) => character.characterId === input.delegateId);
  if (!delegate) return { ok: false, code: 'UNKNOWN_CHARACTER' };
  if (delegate.status !== 'living') return { ok: false, code: 'CHARACTER_DECEASED' };
  if (delegate.characterId === input.actingCharacterId) return { ok: false, code: 'ACTORS_NOT_DISTINCT' };
  if (input.expiresMonthIndex !== null && (!Number.isSafeInteger(input.expiresMonthIndex)
    || input.expiresMonthIndex < input.monthIndex
    || input.expiresMonthIndex > MAX_MONTH_INDEX)) {
    return { ok: false, code: 'INVALID_COMMAND' };
  }

  const permissions = [...input.permissions].sort(compareStableIds);
  const scope = new Set(officeScopedPermissions(office));
  const combatPermission = `combat.command:${officeProvinceById[office.officeId] ?? ''}`;
  for (const permission of permissions) {
    if (permission.startsWith('combat.command:')) {
      if (!officeProvinceById[office.officeId] || permission !== combatPermission) {
        return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
      }
      continue;
    }
    if (!scope.has(permission) || !authorization.authority.permissions.includes(permission)) {
      return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
    }
  }

  const existingIndex = input.politics.delegations.findIndex((delegation) =>
    delegation.officeId === input.officeId && delegation.delegateId === input.delegateId);
  const activeCount = input.politics.delegations.filter((delegation) =>
    delegation.expiresMonthIndex === null || delegation.expiresMonthIndex >= input.monthIndex).length;
  if (existingIndex < 0
    && (activeCount >= 64 || input.politics.delegations.length >= 64)) {
    return { ok: false, code: 'ACTIVE_DELEGATION_CAP' };
  }

  const delegation = {
    delegationId: existingIndex >= 0
      ? input.politics.delegations[existingIndex]!.delegationId
      : deriveStableId('delegation', `${input.officeId}|${input.delegateId}`),
    officeId: input.officeId,
    grantorId: input.actingCharacterId,
    delegateId: input.delegateId,
    permissions,
    expiresMonthIndex: input.expiresMonthIndex,
  };
  const politics = structuredClone(input.politics);
  const previous = existingIndex >= 0 ? politics.delegations[existingIndex]! : null;
  if (existingIndex >= 0) politics.delegations[existingIndex] = delegation;
  else politics.delegations.push(delegation);
  const events = previous === null
    ? [delegationEventDraft('delegation_granted', delegation)]
    : [
      delegationEventDraft('delegation_revoked', previous, 'explicit'),
      delegationEventDraft('delegation_granted', delegation),
    ];
  return { ok: true, politics, events };
}

function revokeM4Delegation(input: {
  readonly politics: M4WorldState['politics'];
  readonly characters: M4WorldState['characters'];
  readonly monthIndex: number;
  readonly actingCharacterId: ActorId;
  readonly delegationId: string;
}): DelegationResult {
  const authorization = authorizePoliticsCommand({
    politics: input.politics,
    characters: input.characters,
    actingCharacterId: input.actingCharacterId,
    monthIndex: input.monthIndex,
    mode: 'public',
  });
  if (!authorization.ok) return authorization;

  const delegation = input.politics.delegations
    .find((candidate) => candidate.delegationId === input.delegationId);
  if (!delegation) return { ok: false, code: 'INVALID_COMMAND' };
  if (delegation.grantorId !== input.actingCharacterId) return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  const office = input.politics.offices.find((candidate) => candidate.officeId === delegation.officeId);
  if (!office || office.holderId !== delegation.grantorId) return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };

  const politics = structuredClone(input.politics);
  politics.delegations = politics.delegations
    .filter((candidate) => candidate.delegationId !== delegation.delegationId);
  return { ok: true, politics, events: [delegationEventDraft('delegation_revoked', delegation, 'explicit')] };
}

function guardsFor(
  characters: M4WorldState['characters'],
  health: M4WorldState['healthByCharacterId'],
  captorCharacterId: string,
): 0 | 1 {
  const captor = characters.find((character) => character.characterId === captorCharacterId);
  const captorHealth = health[captorCharacterId];
  if (!captor || captor.status !== 'living' || !captorHealth) return 0;
  if (captorHealth.vitality <= 0 || captorHealth.captivity !== null) return 0;
  return 1;
}

/**
 * Applies one public M4 command against a revision-bound archive budget
 * snapshot. Every producer runs on a cloned draft and either the whole
 * transaction commits with one revision bump or the input reference is
 * returned untouched.
 */
export function executeM4Command(
  state: M4WorldState,
  input: unknown,
  archive: M4ArchiveBudgetContext,
): M4CommandOutcome {
  const inputCommandId = commandIdOf(input);
  const parsed = m4CommandSchema.safeParse(input);
  if (!parsed.success) return rejectM4(state, inputCommandId, 'INVALID_COMMAND', formatIssues(parsed.error.issues));
  const command: M4PublicCommand = parsed.data;
  const fingerprint = hashCanonical({ actorId: command.actorId, kind: command.kind, payload: command.payload });

  const existing = state.commandLog.find((entry) => entry.commandId === command.commandId);
  if (existing) {
    return existing.fingerprint === fingerprint
      ? {
        result: { status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true },
        state,
      }
      : rejectM4(state, command.commandId, 'COMMAND_ID_REUSED', 'This command id was already used with a different payload');
  }
  if (command.expectedRevision !== state.revision) {
    return rejectM4(state, command.commandId, 'STALE_REVISION', `Expected revision ${command.expectedRevision} but the world is at ${state.revision}`);
  }
  const controlledCharacterId = state.politics.controlledCharacterId;
  const controlledCharacter = controlledCharacterId === null
    ? undefined
    : state.characters.find((character) => character.characterId === controlledCharacterId);
  if (controlledCharacterId === null || command.actorId !== controlledCharacterId
    || controlledCharacter?.status !== 'living') {
    return rejectM4(state, command.commandId, 'UNAUTHORIZED_ACTOR', 'The command envelope is not authorized by the controlled character');
  }
  if (actingCharacterIdOf(command) !== command.actorId) {
    return rejectM4(state, command.commandId, 'UNAUTHORIZED_ACTOR', 'The acting character must be the command actor');
  }

  const registry = findContentRegistry(state.content.hash);
  if (!registry) return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M4 simulation content is unavailable');
  let content: M4Content;
  try {
    content = m4Content(registry);
  } catch (error) {
    return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M4 content');
  }
  const officeProvinceById = officeProvinceOverlay(state, content);
  const schema = createM4WorldStateSchema(officeProvinceById);
  const validState = schema.safeParse(state);
  if (!validState.success) {
    return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', formatIssues(validState.error.issues));
  }
  if (archive.worldId !== state.worldId || archive.headRevision !== state.revision
    || archive.budget.monthIndex !== state.clock.monthIndex
    || archive.budget.targetMonthStatus !== 'current') {
    return rejectM4(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'Archive budget context is stale or does not cover the current month');
  }
  if (archive.budget.retainedLedgerSuffixCount !== state.economy.ledger.length
    || archive.budget.ledgerEntryCount !== state.economy.ledger.filter((entry) => entry.monthIndex === state.clock.monthIndex).length) {
    return rejectM4(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'Archive ledger counts do not match the supplied state');
  }

  const m3State = state as unknown as M3WorldState;
  const monthIndex = state.clock.monthIndex;
  let politics = state.politics;
  let economy = state.economy;
  let contracts = state.contracts;
  let characters = state.characters;
  let goals = state.goals;
  let activities = state.activities;
  let healthByCharacterId = state.healthByCharacterId;
  let rng = state.rng;
  let healthChanged = false;
  let rngChanged = false;
  let eventDrafts: M4EventDraft[] = [];
  let combatOperations: CombatOperations | null = null;
  let combatDeaths: readonly DeathRecord[] = [];

  if (command.kind === 'create_contract') {
    const created = createContract({
      state: m3State,
      commandId: command.commandId,
      commandExecutionId: command.commandId,
      actingCharacterId: command.payload.actingCharacterId,
      issuerAccountId: command.payload.issuerAccountId,
      objective: command.payload.objective,
      deadlineMonthIndex: command.payload.deadlineMonthIndex,
      monthIndex,
      rewardResourceId: command.payload.rewardResourceId,
      rewardQuantity: command.payload.rewardQuantity,
    });
    if (!created.ok) {
      const code: M4RejectionCode = created.code === 'ACTIVE_CONTRACT_CAP'
        || created.code === 'OFFICE_PERMISSION_DENIED'
        || created.code === 'CONTROLLED_ACTOR_MISMATCH'
        ? created.code
        : 'INVALID_COMMAND';
      return rejectM4(state, command.commandId, code, `Contract creation rejected: ${created.code}`);
    }
    const issuerAccount = state.economy.accounts.find((account) => account.accountId === created.contract.issuerAccountId)!;
    const escrow = applyEconomyOperations({
      state: economy,
      monthIndex,
      historyComplete: true,
      operations: [created.economyOperation],
    });
    if (!escrow.ok) {
      const code: M4RejectionCode = escrow.code === 'BUDGET_HISTORY_INCOMPLETE' || escrow.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? escrow.code
        : escrow.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
      return rejectM4(state, command.commandId, code, `Economy rejected contract escrow: ${escrow.code}`);
    }
    economy = escrow.state;
    contracts = [...state.contracts, created.contract];
    const objective = created.contract.objective;
    const destination = objective.kind === 'deliver_resource'
      ? state.economy.accounts.find((account) => account.accountId === objective.destinationAccountId)
      : undefined;
    eventDrafts = [{
      type: created.event.type,
      budgetClass: 'public_command',
      participants: politicsParticipants(
        { kind: 'character', id: created.contract.issuerCharacterId },
        { kind: 'office', id: created.contract.issuerOfficeId },
        ...(issuerAccount.kind === 'settlement'
          ? [{ kind: 'settlement' as const, id: issuerAccount.settlementId }]
          : []),
        { kind: 'account', id: created.contract.issuerAccountId },
        { kind: 'account', id: created.contract.escrowAccountId },
        { kind: 'contract', id: created.contract.contractId },
        ...(objective.kind === 'deliver_resource' && destination?.kind === 'settlement'
          ? [
            { kind: 'account' as const, id: destination.accountId },
            { kind: 'settlement' as const, id: destination.settlementId },
          ]
          : objective.kind === 'reach_province'
            ? [{ kind: 'province' as const, id: objective.targetProvinceId }]
            : []),
      ),
      payload: created.event.payload,
    }];
  } else if (command.kind === 'accept_contract') {
    const contract = state.contracts.find((candidate) => candidate.contractId === command.payload.contractId);
    if (!contract) return rejectM4(state, command.commandId, 'INVALID_COMMAND', 'The contract is not active');
    const recipient = state.characters.find((character) => character.characterId === command.payload.actingCharacterId);
    const authority = derivePoliticsAuthority({
      politics: state.politics,
      characters: state.characters,
      characterId: command.payload.actingCharacterId,
      monthIndex,
    });
    const authorizedRewardAccountIds = state.economy.accounts
      .filter((account) => account.kind === 'settlement'
        && account.resourceId === contract.rewardResourceId
        && authority.permissions.includes(`account.spend:${account.settlementId}`))
      .map((account) => account.accountId);
    const accepted = acceptContract({
      contract,
      recipientCharacterId: command.payload.actingCharacterId,
      authorizedRewardAccountIds,
      recipientGoalCount: recipient?.goalIds.length ?? 0,
      recipientLocationId: recipient?.locationId ?? '',
    });
    if (!accepted.ok) {
      const code: M4RejectionCode = accepted.code === 'GOAL_CAPACITY' || accepted.code === 'NO_REWARD_ACCOUNT'
        ? accepted.code
        : 'INVALID_COMMAND';
      return rejectM4(state, command.commandId, code, `Contract acceptance rejected: ${accepted.code}`);
    }
    const routeContent = accepted.atTarget ? findContentRegistry(state.content.hash)?.m1Content() : null;
    if (accepted.atTarget && !routeContent) {
      return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'Pinned M1 goal content is unavailable');
    }
    const contractFacts = accepted.atTarget ? archive.contractFactsById?.[contract.contractId] : null;
    if (accepted.atTarget && !contractFacts) {
      return rejectM4(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'The archive did not provide this contract terminal projection');
    }
    contracts = state.contracts.map((candidate) => candidate.contractId === contract.contractId ? accepted.contract : candidate);
    if (accepted.goalRequest) {
      if (!recipient) return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'Accepted contract recipient is missing');
      const goalId = deriveStableId('goal', `${recipient.characterId}|${contract.contractId}`);
      goals = [...state.goals, {
        goalId,
        templateGoalId: contract.contractId,
        actorId: recipient.characterId,
        kind: 'reach_province' as const,
        targetProvinceId: accepted.goalRequest.targetProvinceId,
        contractId: contract.contractId,
        status: 'open' as const,
        cycleIndex: 0,
        progress: 0,
        createdMonthIndex: monthIndex,
        waitMonths: 0,
      }];
      characters = state.characters.map((character) => character.characterId === recipient.characterId
        ? { ...character, goalIds: [...character.goalIds, goalId].sort(compareStableIds) }
        : character);
    }
    const rewardAccount = state.economy.accounts.find((account) => account.accountId === accepted.contract.recipientRewardAccountId)!;
    eventDrafts = [{
      type: 'contract_accepted',
      budgetClass: 'public_command',
      participants: politicsParticipants(
        { kind: 'character', id: command.payload.actingCharacterId },
        { kind: 'contract', id: contract.contractId },
        { kind: 'account', id: rewardAccount.accountId },
        ...(rewardAccount.kind === 'settlement' ? [{ kind: 'settlement' as const, id: rewardAccount.settlementId }] : []),
        ...(accepted.goalRequest ? [{ kind: 'province' as const, id: accepted.goalRequest.targetProvinceId }] : []),
      ),
      payload: {
        contractId: contract.contractId,
        recipientCharacterId: command.payload.actingCharacterId,
        rewardAccountId: accepted.contract.recipientRewardAccountId,
      },
    }];
    if (accepted.atTarget && accepted.goalRequest && recipient && routeContent && contractFacts) {
      const stagedRecipient = characters.find((character) => character.characterId === recipient.characterId);
      const boundGoal = goals.find((goal) => 'contractId' in goal && goal.contractId === contract.contractId);
      if (!stagedRecipient || !boundGoal || boundGoal.kind !== 'reach_province') {
        return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'At-target contract goal was not staged');
      }
      completeM3BoundGoal(stagedRecipient as unknown as Character, boundGoal);
      const terminal = settleContract({
        contract: accepted.contract,
        outcome: 'completed',
        monthIndex,
        expectedRevision: state.revision,
        archiveFacts: contractFacts,
        goalAlreadyCompleted: true,
      });
      if (!terminal.ok) {
        const code: M4RejectionCode = terminal.code === 'CONTRACT_ALREADY_TERMINAL'
          ? terminal.code
          : terminal.code === 'STALE_ARCHIVE_FACTS' || terminal.code === 'ARCHIVE_FACTS_REQUIRED'
            ? 'BUDGET_HISTORY_INCOMPLETE'
            : 'INVALID_COMMAND';
        return rejectM4(state, command.commandId, code, `At-target contract settlement rejected: ${terminal.code}`);
      }
      const paid = applyEconomyOperations({
        state: economy,
        monthIndex,
        historyComplete: true,
        operations: [{ ...terminal.settlement.economyOperation, commandExecutionId: command.commandId }],
      });
      if (!paid.ok) {
        const code: M4RejectionCode = paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? paid.code
          : paid.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
        return rejectM4(state, command.commandId, code, `Economy rejected at-target settlement: ${paid.code}`);
      }
      economy = paid.state;
      contracts = state.contracts.filter((candidate) => candidate.contractId !== contract.contractId);
      eventDrafts.push(
        {
          type: 'contract_completed',
          budgetClass: 'public_command',
          participants: politicsParticipants(
            { kind: 'character', id: recipient.characterId },
            { kind: 'contract', id: contract.contractId },
            { kind: 'account', id: terminal.settlement.sourceAccountId },
            { kind: 'account', id: terminal.settlement.destinationAccountId },
          ),
          payload: {
            contractId: contract.contractId,
            outcome: 'completed',
            settledAmount: terminal.settlement.amount,
            settledResourceId: terminal.settlement.resourceId,
            issuerAccountId: contract.issuerAccountId,
            recipientCharacterId: recipient.characterId,
            recipientAccountId: accepted.contract.recipientRewardAccountId,
          },
        },
        {
          type: 'contract_settled',
          budgetClass: 'public_command',
          participants: politicsParticipants(
            { kind: 'contract', id: contract.contractId },
            { kind: 'account', id: terminal.settlement.sourceAccountId },
            { kind: 'account', id: terminal.settlement.destinationAccountId },
          ),
          payload: {
            contractId: contract.contractId,
            outcome: 'completed',
            amount: terminal.settlement.amount,
            resourceId: terminal.settlement.resourceId,
            sourceAccountId: terminal.settlement.sourceAccountId,
            destinationAccountId: terminal.settlement.destinationAccountId,
          },
        },
      );
    }
  } else if (command.kind === 'start_travel') {
    const contract = state.contracts.find((candidate) => candidate.contractId === command.payload.contractId);
    const actor = state.characters.find((character) => character.characterId === command.payload.actingCharacterId);
    const goal = state.goals.find((candidate) => 'contractId' in candidate
      && candidate.contractId === command.payload.contractId && candidate.status === 'open');
    const routes = findContentRegistry(state.content.hash)?.m1Content();
    if (!contract || !actor || !routes) {
      return rejectM4(state, command.commandId, 'INVALID_COMMAND', 'The accepted travel contract or pinned route content is unavailable');
    }
    const started = startContractTravel({
      contract,
      actingCharacterId: command.payload.actingCharacterId,
      character: actor as unknown as Character,
      goal: goal ?? null,
      routeEdges: routes.routeEdges,
      monthIndex,
    });
    if (!started.ok) return rejectM4(state, command.commandId, 'INVALID_COMMAND', `Contract travel rejected: ${started.code}`);
    const request = started.activityRequest;
    const activityId = deriveStableId('activity', `${request.actorId}|${request.contractId}`);
    const firstEdge = routes.routeEdges.find((edge) => edge.edgeId === request.edgeIds[0]);
    if (!firstEdge) return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'Contract route has no first edge');
    activities = [...state.activities, {
      activityId,
      actorId: request.actorId,
      goalId: request.goalId,
      targetId: request.targetProvinceId,
      startMonthIndex: monthIndex,
      durationMonths: request.durationMonths,
      remainingMonths: request.durationMonths,
      progress: 0,
      status: 'active' as const,
      outcome: null,
      interruptionPolicy: 'contract_terminal' as const,
      resourceReservations: [],
      kind: 'travel' as const,
      edgeIds: [...request.edgeIds],
      currentLegIndex: 0,
      currentLegRemaining: firstEdge.durationMonths,
      contractId: request.contractId,
    }];
    characters = state.characters.map((character) => character.characterId === actor.characterId
      ? { ...character, activeActivityId: activityId }
      : character);
    eventDrafts = [{
      type: 'activity_started',
      budgetClass: 'public_command',
      participants: politicsParticipants(
        { kind: 'character', id: actor.characterId },
        { kind: 'contract', id: request.contractId },
        { kind: 'province', id: request.targetProvinceId },
      ),
      payload: {
        characterId: actor.characterId,
        goalId: request.goalId,
        activityId,
        kind: 'travel',
        targetId: request.targetProvinceId,
      },
    }];
  } else if (command.kind === 'cancel_contract') {
    const contract = state.contracts.find((candidate) => candidate.contractId === command.payload.contractId);
    if (!contract) return rejectM4(state, command.commandId, 'INVALID_COMMAND', 'The contract is not active');
    const contractFacts = archive.contractFactsById?.[command.payload.contractId];
    if (!contractFacts) {
      return rejectM4(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'The archive did not provide this contract terminal projection');
    }
    const boundActivity = state.activities.find((activity) => 'contractId' in activity
      && activity.contractId === command.payload.contractId);
    const boundGoal = state.goals.find((goal) => 'contractId' in goal && goal.contractId === command.payload.contractId);
    const cancelled = cancelContract({
      contract,
      actingCharacterId: command.payload.actingCharacterId,
      monthIndex,
      expectedRevision: state.revision,
      archiveFacts: contractFacts,
      boundActivity: boundActivity ? {
        activityId: boundActivity.activityId,
        actorId: boundActivity.actorId,
        contractId: command.payload.contractId,
      } : null,
    });
    if (!cancelled.ok) {
      const code: M4RejectionCode = cancelled.code === 'CONTRACT_ALREADY_TERMINAL'
        ? cancelled.code
        : cancelled.code === 'STALE_ARCHIVE_FACTS' || cancelled.code === 'ARCHIVE_FACTS_REQUIRED'
          ? 'BUDGET_HISTORY_INCOMPLETE'
          : 'INVALID_COMMAND';
      return rejectM4(state, command.commandId, code, `Contract cancellation rejected: ${cancelled.code}`);
    }
    const refunded = applyEconomyOperations({
      state: state.economy,
      monthIndex,
      historyComplete: true,
      operations: [{ ...cancelled.settlement.economyOperation, commandExecutionId: command.commandId }],
    });
    if (!refunded.ok) {
      const code: M4RejectionCode = refunded.code === 'BUDGET_HISTORY_INCOMPLETE' || refunded.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? refunded.code
        : refunded.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
      return rejectM4(state, command.commandId, code, `Economy rejected contract refund: ${refunded.code}`);
    }
    economy = refunded.state;
    contracts = state.contracts.filter((candidate) => candidate.contractId !== command.payload.contractId);
    if (cancelled.goalRequest) {
      goals = state.goals.map((goal) => 'contractId' in goal && goal.contractId === command.payload.contractId
        ? { ...goal, status: 'cancelled' as const }
        : goal);
      characters = state.characters.map((character) => character.characterId === cancelled.goalRequest!.actorId
        ? { ...character, goalIds: character.goalIds.filter((goalId) => goalId !== boundGoal?.goalId) }
        : character);
    }
    if (cancelled.activityInterruption) {
      activities = state.activities.filter((activity) => activity.activityId !== cancelled.activityInterruption!.activityId);
      characters = characters.map((character) => character.characterId === cancelled.activityInterruption!.actorId
        ? { ...character, activeActivityId: null }
        : character);
    }
    const eventPayload = cancelled.event.payload;
    eventDrafts = [
      ...(cancelled.activityInterruption ? [{
        type: 'activity_interrupted',
        budgetClass: 'public_command' as const,
        participants: politicsParticipants(
          { kind: 'character' as const, id: cancelled.activityInterruption.actorId },
          { kind: 'contract' as const, id: command.payload.contractId },
        ),
        payload: {
          activityId: cancelled.activityInterruption.activityId,
          actorId: cancelled.activityInterruption.actorId,
          reason: cancelled.activityInterruption.reason,
          contractId: command.payload.contractId,
        },
      }] : []),
      {
        type: cancelled.event.type,
        budgetClass: 'public_command',
        participants: politicsParticipants(
          { kind: 'character', id: eventPayload.cancelledByCharacterId },
          { kind: 'character', id: contract.issuerCharacterId },
          ...(eventPayload.recipientCharacterId === null ? [] : [{ kind: 'character' as const, id: eventPayload.recipientCharacterId }]),
          { kind: 'contract', id: command.payload.contractId },
          { kind: 'account', id: eventPayload.issuerAccountId },
          ...(eventPayload.recipientAccountId === null ? [] : [{ kind: 'account' as const, id: eventPayload.recipientAccountId }]),
        ),
        payload: eventPayload,
      },
      {
        type: 'contract_settled',
        budgetClass: 'public_command',
        participants: politicsParticipants(
          { kind: 'contract', id: command.payload.contractId },
          { kind: 'account', id: cancelled.settlement.sourceAccountId },
          { kind: 'account', id: cancelled.settlement.destinationAccountId },
        ),
        payload: {
          contractId: command.payload.contractId,
          outcome: 'cancelled',
          amount: cancelled.settlement.amount,
          resourceId: cancelled.settlement.resourceId,
          sourceAccountId: cancelled.settlement.sourceAccountId,
          destinationAccountId: cancelled.settlement.destinationAccountId,
        },
      },
    ];
  } else if (command.kind === 'set_delegation') {
    const transition = setM4Delegation({
      politics: state.politics,
      characters: state.characters,
      monthIndex,
      actingCharacterId: command.payload.actingCharacterId,
      officeId: command.payload.officeId,
      delegateId: command.payload.delegateId,
      permissions: command.payload.permissions,
      expiresMonthIndex: command.payload.expiresMonthIndex,
    }, officeProvinceById);
    if (!transition.ok) return rejectM4(state, command.commandId, transition.code, 'The politics command was rejected');
    politics = transition.politics;
    eventDrafts = transition.events;
  } else if (command.kind === 'revoke_delegation') {
    const transition = revokeM4Delegation({
      politics: state.politics,
      characters: state.characters,
      monthIndex,
      actingCharacterId: command.payload.actingCharacterId,
      delegationId: command.payload.delegationId,
    });
    if (!transition.ok) return rejectM4(state, command.commandId, transition.code, 'The politics command was rejected');
    politics = transition.politics;
    eventDrafts = transition.events;
  } else if (command.kind === 'transfer_resources') {
    const source = state.economy.accounts.find((account) => account.accountId === command.payload.sourceAccountId);
    if (!source || source.kind !== 'settlement') {
      return rejectM4(state, command.commandId, 'INVALID_COMMAND', 'Transfer source must be a settlement account');
    }
    const debitAuthorization = authorizePoliticsCommand({
      politics: state.politics,
      characters: state.characters,
      actingCharacterId: command.payload.actingCharacterId,
      monthIndex,
      mode: 'public',
      requiredPermission: `account.spend:${source.settlementId}`,
    });
    if (!debitAuthorization.ok) return rejectM4(state, command.commandId, debitAuthorization.code, 'The acting character lacks source-settlement debit authority');
    if (command.payload.contractId !== undefined) {
      const deliveryId = command.payload.deliveryId!;
      const contractFacts = archive.contractFactsById?.[command.payload.contractId];
      if (!contractFacts) {
        return rejectM4(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', 'The archive did not provide this contract delivery receipt projection');
      }
      const prepared = prepareContractDelivery({
        contract: state.contracts.find((candidate) => candidate.contractId === command.payload.contractId) ?? null,
        contractId: command.payload.contractId,
        actingCharacterId: command.payload.actingCharacterId,
        sourceAccountId: command.payload.sourceAccountId,
        destinationAccountId: command.payload.destinationAccountId,
        resourceId: command.payload.resourceId,
        requested: command.payload.quantity,
        deliveryId,
        monthIndex,
        expectedRevision: state.revision,
        archiveFacts: contractFacts,
      });
      if (!prepared.ok) {
        const code: M4RejectionCode = prepared.code === 'DELIVERY_ID_REUSED'
          || prepared.code === 'DELIVERY_EXCEEDS_REMAINING'
          || prepared.code === 'CONTRACT_ALREADY_TERMINAL'
          ? prepared.code
          : prepared.code === 'STALE_ARCHIVE_FACTS' || prepared.code === 'ARCHIVE_FACTS_REQUIRED'
            ? 'BUDGET_HISTORY_INCOMPLETE'
            : 'INVALID_COMMAND';
        return rejectM4(state, command.commandId, code, `Contract delivery rejected: ${prepared.code}`);
      }
      if (prepared.duplicate) {
        return {
          result: { status: 'duplicate', commandId: command.commandId, revision: state.revision, duplicate: true },
          state,
        };
      }
      const staged = applyEconomyOperations({
        state: state.economy,
        monthIndex,
        historyComplete: true,
        operations: [{ ...prepared.economyOperation!, commandExecutionId: command.commandId }],
      });
      if (!staged.ok) {
        const code: M4RejectionCode = staged.code === 'BUDGET_HISTORY_INCOMPLETE' || staged.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? staged.code
          : staged.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
        return rejectM4(state, command.commandId, code, `Economy rejected contract delivery: ${staged.code}`);
      }
      const effect = staged.transfers[0];
      if (!effect) return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'Economy omitted the staged delivery effect');
      const delivered = applyContractDeliveryEffect({
        prepared: prepared.prepared!,
        effect,
        monthIndex,
        expectedRevision: state.revision,
        archiveFacts: contractFacts,
      });
      if (!delivered.ok) {
        const code: M4RejectionCode = delivered.code === 'CONTRACT_ALREADY_TERMINAL'
          || delivered.code === 'DELIVERY_EXCEEDS_REMAINING'
          ? delivered.code
          : delivered.code === 'STALE_ARCHIVE_FACTS' || delivered.code === 'ARCHIVE_FACTS_REQUIRED'
            ? 'BUDGET_HISTORY_INCOMPLETE'
            : 'INVALID_COMMAND';
        return rejectM4(state, command.commandId, code, `Contract delivery effect rejected: ${delivered.code}`);
      }
      economy = staged.state;
      if (delivered.settlement) {
        const settlement = delivered.settlement;
        const paid = applyEconomyOperations({
          state: economy,
          monthIndex,
          historyComplete: true,
          operations: [{ ...settlement.economyOperation, commandExecutionId: command.commandId }],
        });
        if (!paid.ok) {
          const code: M4RejectionCode = paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
            ? paid.code
            : paid.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
          return rejectM4(state, command.commandId, code, `Economy rejected contract settlement: ${paid.code}`);
        }
        economy = paid.state;
      }
      const currentContract = prepared.prepared!.contract;
      contracts = delivered.contract === null
        ? state.contracts.filter((candidate) => candidate.contractId !== currentContract.contractId)
        : state.contracts.map((candidate) => candidate.contractId === currentContract.contractId ? delivered.contract! : candidate);
      const destination = state.economy.accounts.find((account) => account.accountId === effect.destinationAccountId);
      if (!destination || destination.kind !== 'settlement') {
        return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'Contract delivery destination is not a settlement account');
      }
      eventDrafts = [
        {
          type: 'resources_transferred',
          budgetClass: 'public_command',
          participants: politicsParticipants(
            { kind: 'character', id: command.payload.actingCharacterId },
            { kind: 'contract', id: currentContract.contractId },
            { kind: 'account', id: effect.sourceAccountId },
            { kind: 'account', id: effect.destinationAccountId },
            { kind: 'settlement', id: source.settlementId },
            { kind: 'settlement', id: destination.settlementId },
          ),
          payload: {
            sourceAccountId: effect.sourceAccountId,
            destinationAccountId: effect.destinationAccountId,
            resourceId: effect.resourceId,
            requested: effect.requested,
            transferred: effect.transferred,
            shortfall: effect.shortfall,
            contractId: currentContract.contractId,
            deliveryId,
            receiptFingerprint: delivered.receiptFingerprint,
          },
        },
        {
          type: 'contract_delivery_progressed',
          budgetClass: 'public_command',
          participants: politicsParticipants(
            { kind: 'character', id: command.payload.actingCharacterId },
            { kind: 'contract', id: currentContract.contractId },
            { kind: 'account', id: effect.sourceAccountId },
            { kind: 'account', id: effect.destinationAccountId },
          ),
          payload: {
            contractId: currentContract.contractId,
            deliveryId,
            requested: delivered.progress.requested,
            transferred: delivered.progress.transferred,
            shortfall: delivered.progress.shortfall,
            cumulativeDelivered: delivered.progress.cumulativeDelivered,
          },
        },
        ...(delivered.settlement ? [
          {
            type: 'contract_completed',
            budgetClass: 'public_command' as const,
            participants: politicsParticipants(
              { kind: 'character', id: currentContract.issuerCharacterId },
              { kind: 'character', id: currentContract.recipientCharacterId! },
              { kind: 'contract', id: currentContract.contractId },
              { kind: 'account', id: currentContract.issuerAccountId },
              { kind: 'account', id: currentContract.recipientRewardAccountId! },
            ),
            payload: {
              contractId: currentContract.contractId,
              outcome: 'completed',
              settledAmount: delivered.settlement.amount,
              settledResourceId: delivered.settlement.resourceId,
              issuerAccountId: currentContract.issuerAccountId,
              recipientCharacterId: currentContract.recipientCharacterId!,
              recipientAccountId: currentContract.recipientRewardAccountId!,
            },
          },
          {
            type: 'contract_settled',
            budgetClass: 'public_command' as const,
            participants: politicsParticipants(
              { kind: 'contract', id: currentContract.contractId },
              { kind: 'account', id: delivered.settlement.sourceAccountId },
              { kind: 'account', id: delivered.settlement.destinationAccountId },
            ),
            payload: {
              contractId: currentContract.contractId,
              outcome: 'completed',
              amount: delivered.settlement.amount,
              resourceId: delivered.settlement.resourceId,
              sourceAccountId: delivered.settlement.sourceAccountId,
              destinationAccountId: delivered.settlement.destinationAccountId,
            },
          },
        ] : []),
      ];
    } else {
      const result = applyEconomyOperations({
        state: state.economy,
        monthIndex,
        historyComplete: true,
        operations: [{
          kind: 'transfer_resources',
          sourceAccountId: command.payload.sourceAccountId,
          destinationAccountId: command.payload.destinationAccountId,
          resourceId: command.payload.resourceId,
          quantity: command.payload.quantity,
          commandExecutionId: command.commandId,
        }],
      });
      if (!result.ok) {
        const code: M4RejectionCode = result.code === 'BUDGET_HISTORY_INCOMPLETE' || result.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? result.code
          : result.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND';
        return rejectM4(state, command.commandId, code, `Economy rejected transfer: ${result.code}`);
      }
      const transfer = result.transfers[0]!;
      const destination = state.economy.accounts.find((account) => account.accountId === transfer.destinationAccountId)!;
      if (destination.kind !== 'settlement') return rejectM4(state, command.commandId, 'INVALID_COMMAND', 'Transfer destination must be a settlement account');
      economy = result.state;
      eventDrafts = [{
        type: 'resources_transferred',
        budgetClass: 'public_command',
        participants: politicsParticipants(
          { kind: 'character', id: command.payload.actingCharacterId },
          { kind: 'account', id: transfer.sourceAccountId },
          { kind: 'settlement', id: source.settlementId },
          { kind: 'account', id: transfer.destinationAccountId },
          { kind: 'settlement', id: destination.settlementId },
        ),
        payload: {
          sourceAccountId: transfer.sourceAccountId,
          destinationAccountId: transfer.destinationAccountId,
          resourceId: transfer.resourceId,
          requested: transfer.requested,
          transferred: transfer.transferred,
          shortfall: transfer.shortfall,
          contractId: null,
          deliveryId: null,
          receiptFingerprint: null,
        },
      }];
    }
  } else if (command.kind === 'start_combat') {
    const roster = [...command.payload.allyIds, ...command.payload.opponentIds];
    const combatCharacters: CombatCharacter[] = [];
    for (const characterId of roster) {
      const character = state.characters.find((candidate) => candidate.characterId === characterId);
      const health = state.healthByCharacterId[characterId];
      if (!character || !health) {
        return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'Combat participant is missing from the world');
      }
      combatCharacters.push({
        characterId,
        status: character.status,
        locationId: character.locationId,
        activeActivityId: character.activeActivityId,
        attributes: character.attributes,
        skills: character.skills,
        health: health as unknown as CombatCharacter['health'],
      });
    }
    const strategyIdByCharacterId: Record<string, string> = {};
    for (const characterId of roster) {
      if (!(characterId in command.payload.ordersByCharacterId)) {
        strategyIdByCharacterId[characterId] = BASIC_STRATEGY_ID;
      }
    }
    const existingCaptivesByCaptorId: Record<string, string[]> = {};
    for (const [captiveId, health] of Object.entries(state.healthByCharacterId)) {
      if (!health.captivity) continue;
      const captorId = health.captivity.captorCharacterId;
      existingCaptivesByCaptorId[captorId] = [...(existingCaptivesByCaptorId[captorId] ?? []), captiveId];
    }
    let arena: ReturnType<M4Content['arena']>;
    let combatContent: CombatContent;
    try {
      arena = content.arena(command.payload.arenaId);
      combatContent = {
        arenas: [arena],
        techniques: content.techniques(),
        strategies: [content.strategy(BASIC_STRATEGY_ID)],
      };
    } catch (error) {
      return rejectM4(state, command.commandId, 'INVALID_COMMAND', error instanceof Error ? error.message : 'Invalid combat content');
    }
    const resolved = resolveCombat({
      monthIndex,
      commandId: command.commandId,
      actorId: command.actorId,
      arenaId: command.payload.arenaId,
      mode: command.payload.mode,
      objective: command.payload.objective,
      allyIds: command.payload.allyIds,
      opponentIds: command.payload.opponentIds,
      ordersByCharacterId: command.payload.ordersByCharacterId,
      strategyIdByCharacterId,
      characters: combatCharacters,
      content: combatContent,
      existingCaptivesByCaptorId,
      rng: state.rng,
    });
    if (resolved.status === 'rejected') {
      return rejectM4(
        state,
        command.commandId,
        resolved.code === 'INVALID_STATE' ? 'INVARIANT_VIOLATION' : 'INVALID_COMMAND',
        `Combat rejected: ${resolved.detail}`,
      );
    }
    const deaths = resolved.operations.deaths.map((death) => deathRecord(state, death.characterId));
    eventDrafts = [
      ...resolved.events,
      ...resolved.operations.releases.map((release) => ({
        type: 'captive_released',
        budgetClass: 'captivity' as const,
        participants: politicsParticipants(
          characterRef(release.captiveCharacterId),
          characterRef(release.captorCharacterId),
        ),
        payload: {
          captiveCharacterId: release.captiveCharacterId,
          captorCharacterId: release.captorCharacterId,
          reason: release.reason,
          releaseMonthIndex: monthIndex,
        },
      })),
      ...deaths.map((death) => deathEventDraft(death, monthIndex, 'combat')),
    ];
    combatOperations = resolved.operations;
    combatDeaths = deaths;
    rng = resolved.rngAfter;
    rngChanged = true;
  } else if (command.kind === 'attempt_escape') {
    const captiveId = command.payload.captiveCharacterId;
    const health = state.healthByCharacterId[captiveId];
    const captive = state.characters.find((character) => character.characterId === captiveId);
    if (!health?.captivity || !captive || captive.status !== 'living') {
      return rejectM4(state, command.commandId, 'INVALID_COMMAND', 'The acting character is not a living captive');
    }
    if (health.lastEscapeAttemptMonthIndex === monthIndex) {
      return rejectM4(state, command.commandId, 'INVALID_COMMAND', 'This captive already attempted an escape this month');
    }
    const captorId = health.captivity.captorCharacterId;
    const captor = state.characters.find((character) => character.characterId === captorId);
    if (!captor) return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'The recorded captor is missing');
    const guards = guardsFor(state.characters, state.healthByCharacterId, captorId);
    let rollBP: number | null = null;
    let streams: RngStreams | null = null;
    if (guards === 1) {
      streams = RngStreams.fromSnapshot(state.rng);
      rollBP = streams.nextInt(ESCAPE_STREAM, 10_000);
    }
    let outcome: ReturnType<typeof escapeResult>;
    try {
      outcome = escapeResult({
        captiveCharacterId: captive.characterId,
        captorCharacterId: captorId,
        attemptKind: 'player',
        captiveAgility: effectiveAttribute(
          captive.attributes.agility ?? 0,
          health.injuries as unknown as Injury[],
          'agility',
        ),
        guards,
        guardAgility: guards === 1
          ? effectiveAttribute(
            captor.attributes.agility ?? 0,
            state.healthByCharacterId[captorId]!.injuries as unknown as Injury[],
            'agility',
          )
          : 0,
        monthIndex,
        rollBP,
        lastAttemptMonthIndex: health.lastEscapeAttemptMonthIndex,
      });
    } catch {
      return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', 'The escape attempt could not be resolved');
    }
    healthByCharacterId = structuredClone(state.healthByCharacterId);
    const next = healthByCharacterId[captiveId]!;
    next.lastEscapeAttemptMonthIndex = monthIndex;
    if (outcome.success) {
      next.captivity = null;
      next.lastCaptivityExitMonthIndex = monthIndex;
    }
    healthChanged = true;
    if (streams !== null) {
      rng = streams.snapshot();
      rngChanged = true;
    }
    eventDrafts = [{
      type: outcome.event.type,
      budgetClass: 'captivity',
      participants: politicsParticipants(characterRef(captiveId), characterRef(captorId)),
      payload: outcome.event.payload,
    }];
  } else if (command.kind === 'release_captive') {
    const captiveId = command.payload.captiveCharacterId;
    const health = state.healthByCharacterId[captiveId];
    const captive = state.characters.find((character) => character.characterId === captiveId);
    const actor = state.characters.find((character) => character.characterId === command.actorId);
    if (!health?.captivity || !captive || !actor) {
      return rejectM4(state, command.commandId, 'INVALID_COMMAND', 'The release target is not an active captive');
    }
    if (captive.locationId !== actor.locationId) {
      return rejectM4(state, command.commandId, 'CHARACTERS_NOT_COLOCATED', 'Releaser and captive must share a province');
    }
    const captorId = health.captivity.captorCharacterId;
    const authority = derivePoliticsAuthority({
      politics: state.politics,
      characters: state.characters,
      characterId: command.actorId,
      monthIndex,
    });
    const provincePermission = `combat.command:${captive.locationId}`;
    if (captorId !== command.actorId && !authority.permissions.includes(provincePermission)) {
      return rejectM4(state, command.commandId, 'OFFICE_PERMISSION_DENIED', 'Only the recorded captor or a combat authority may release this captive');
    }
    healthByCharacterId = structuredClone(state.healthByCharacterId);
    const next = healthByCharacterId[captiveId]!;
    next.captivity = null;
    next.lastCaptivityExitMonthIndex = monthIndex;
    healthChanged = true;
    eventDrafts = [{
      type: 'captive_released',
      budgetClass: 'captivity',
      participants: politicsParticipants(characterRef(captiveId), characterRef(captorId)),
      payload: {
        captiveCharacterId: captiveId,
        captorCharacterId: captorId,
        reason: 'authorized_command',
        releaseMonthIndex: monthIndex,
      },
    }];
  }

  // Combat deaths run the M3 death transaction once, at encounter terminal:
  // accepted contracts held by the deceased fail, then politics vacates and
  // refills offices, revokes death delegations and transfers control.
  if (combatDeaths.length > 0) {
    const deceasedIds = combatDeaths.map((record) => record.characterId).sort(compareStableIds);
    for (const record of combatDeaths) {
      const deathContracts = [...contracts]
        .filter((contract) => contract.status === 'accepted' && contract.recipientCharacterId === record.characterId)
        .sort((left, right) => compareStableIds(left.contractId, right.contractId));
      for (const contract of deathContracts) {
        const archiveFacts = archive.contractFactsById?.[contract.contractId];
        if (!archiveFacts) {
          return rejectM4(state, command.commandId, 'BUDGET_HISTORY_INCOMPLETE', `Missing archive facts for ${contract.contractId}`);
        }
        const activity = activities.find((item) => 'contractId' in item && item.contractId === contract.contractId);
        const terminal = settleContract({
          contract, outcome: 'failed', failureReason: 'recipient_death', monthIndex,
          expectedRevision: state.revision, archiveFacts,
          boundActivity: activity ? { activityId: activity.activityId, actorId: activity.actorId, contractId: contract.contractId } : null,
        });
        if (!terminal.ok) {
          const code: M4RejectionCode = terminal.code === 'STALE_ARCHIVE_FACTS' || terminal.code === 'ARCHIVE_FACTS_REQUIRED'
            ? 'BUDGET_HISTORY_INCOMPLETE' : 'INVARIANT_VIOLATION';
          return rejectM4(state, command.commandId, code, `Contract settlement rejected: ${terminal.code}`);
        }
        const paid = applyEconomyOperations({
          state: economy, monthIndex, historyComplete: true,
          operations: [{ ...terminal.settlement.economyOperation, commandExecutionId: command.commandId }],
        });
        if (!paid.ok) {
          const code: M4RejectionCode = paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
            ? paid.code : 'INVARIANT_VIOLATION';
          return rejectM4(state, command.commandId, code, `Contract settlement operation rejected: ${paid.code}`);
        }
        economy = paid.state;
        contracts = contracts.filter((item) => item.contractId !== contract.contractId);
        for (const item of terminal.emissions) {
          if (item.type === 'contract_failed') {
            eventDrafts.push({
              type: item.type,
              budgetClass: 'contract_monthly',
              participants: politicsParticipants(
                { kind: 'contract', id: item.contractId },
                { kind: 'character', id: contract.issuerCharacterId },
                ...(contract.recipientCharacterId ? [{ kind: 'character' as const, id: contract.recipientCharacterId }] : []),
                { kind: 'account', id: contract.issuerAccountId },
                { kind: 'account', id: contract.escrowAccountId },
              ),
              payload: {
                contractId: item.contractId, outcome: 'failed', reason: item.reason,
                settledAmount: terminal.settlement.amount, settledResourceId: terminal.settlement.resourceId,
                issuerAccountId: contract.issuerAccountId, recipientCharacterId: contract.recipientCharacterId,
                recipientAccountId: contract.recipientRewardAccountId,
              },
              contractId: item.contractId,
            });
          } else if (item.type !== 'activity_interrupted') {
            eventDrafts.push({
              type: item.type,
              budgetClass: 'contract_monthly',
              participants: politicsParticipants(
                { kind: 'contract', id: item.contractId },
                { kind: 'account', id: terminal.settlement.sourceAccountId },
                { kind: 'account', id: terminal.settlement.destinationAccountId },
              ),
              payload: {
                contractId: item.contractId, outcome: terminal.settlement.outcome, amount: terminal.settlement.amount,
                resourceId: terminal.settlement.resourceId, sourceAccountId: terminal.settlement.sourceAccountId,
                destinationAccountId: terminal.settlement.destinationAccountId,
              },
              contractId: item.contractId,
            });
          }
        }
      }
    }
    const nextCharacters = structuredClone(characters);
    for (const record of combatDeaths) {
      const character = nextCharacters.find((item) => item.characterId === record.characterId);
      if (!character) continue;
      character.status = 'deceased';
      character.deathMonthIndex = monthIndex;
      character.deathCause = 'combat';
    }
    const politicsCleanup = resolvePoliticsMonth({
      politics,
      characters: nextCharacters.map(({ characterId, status, birthMonthIndex }) => ({ characterId, status, birthMonthIndex })),
      parentage: state.parentage,
      completedTeachings: state.completedTeachings,
      monthIndex,
      affectedCharacterIds: deceasedIds.map((id) => actorIdSchema.parse(id)),
    });
    if (!politicsCleanup.ok) {
      return rejectM4(state, command.commandId, 'MONTH_EVENT_BUDGET_EXCEEDED', 'Politics cleanup exceeded its monthly budget');
    }
    politics = politicsCleanup.politics;
    characters = nextCharacters;
    for (const event of politicsCleanup.events) {
      eventDrafts.push({
        type: event.type,
        budgetClass: event.budgetClass,
        participants: event.participants,
        payload: event.payload,
      });
    }
  }

  const source: M4BudgetSource = command.kind === 'start_combat'
    ? 'combat_command'
    : command.kind === 'attempt_escape' || command.kind === 'release_captive'
      ? 'captivity_command'
      : 'ordinary_command';
  const emissions: M4BudgetEmission[] = eventDrafts.map((event) => ({
    budgetClass: event.budgetClass,
    source,
    commandExecutionId: command.commandId,
    contractId: event.contractId ?? null,
    settlementId: event.settlementId ?? null,
  }));
  const budget = checkM4EventBudget({
    monthIndex,
    historyComplete: true,
    unclassifiedLegacyEvents: archive.budget.unclassifiedLegacyEvents,
    emissions: [...archive.budget.emissions, ...emissions],
  });
  if (!budget.ok) return rejectM4(state, command.commandId, budget.code, 'The command exceeds the verified M4 month budget');

  const draft = structuredClone(state) as M4WorldState;
  draft.politics = politics;
  draft.economy = economy;
  draft.contracts = contracts;
  draft.characters = characters;
  draft.goals = goals;
  draft.activities = activities;
  if (healthChanged) draft.healthByCharacterId = healthByCharacterId;
  if (rngChanged) draft.rng = rng;
  if (combatOperations !== null) applyCombatOperations(draft, combatOperations, combatDeaths);
  const events = eventDrafts.map((event) => appendM4Event(draft, event, command.commandId));
  rebuildCurrentMonthCounters(draft);
  draft.revision += 1;
  draft.commandLog.push({
    commandId: command.commandId as CommandId,
    fingerprint,
    revisionAfter: draft.revision,
    monthsAdvanced: 0,
  });
  if (draft.commandLog.length > MAX_COMMAND_LOG) {
    draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
  }
  try {
    schema.parse(draft);
  } catch (error) {
    return rejectM4(state, command.commandId, 'INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M4 state');
  }

  if (command.kind === 'start_combat' && command.payload.interruptionPolicy === 'important-events') {
    const controlledDied = combatDeaths.some((death) => death.characterId === controlledCharacterId);
    const focusedDied = state.focusCharacterId !== null
      && combatDeaths.some((death) => death.characterId === state.focusCharacterId);
    if (controlledDied || focusedDied) {
      const deceasedId = controlledDied ? controlledCharacterId! : state.focusCharacterId!;
      const death = events.find((event) => event.type === 'character_died'
        && (event as { payload: { characterId?: string } }).payload.characterId === deceasedId);
      if (death) {
        return {
          result: {
            status: 'interrupted',
            commandId: command.commandId,
            revision: draft.revision,
            duplicate: false,
            events: events as Extract<M4CommandResult, { status: 'interrupted' }>['events'],
            pauseReason: controlledDied ? 'CONTROLLED_CHARACTER_DIED' : 'FOCUSED_CHARACTER_DIED',
            eventId: eventIdSchema.parse(death.id),
          },
          state: draft,
        };
      }
    }
  }

  return {
    result: {
      status: 'applied',
      commandId: command.commandId,
      revision: draft.revision,
      duplicate: false,
      events: events as Extract<M4CommandResult, { status: 'applied' }>['events'],
    },
    state: draft,
  };
}

/**
 * Runs the M4 monthly pipeline: the frozen M3 phase order plus the health,
 * captivity and combat-death cleanup stages. Every producer runs against a
 * clone; the whole month commits one revision or rejects untouched.
 */
export function advanceM4Month(input: {
  readonly state: M4WorldState;
  readonly archive: M4ArchiveBudgetContext;
  readonly interruptionPolicy: 'none' | 'important-events';
}): M4MonthlyOutcome {
  const { state, archive } = input;
  const monthIndex = state.clock.monthIndex + 1;
  const rejectMonth = (code: M4RejectionCode, message: string): M4MonthlyOutcome => ({
    result: { status: 'rejected', monthIndex, revision: state.revision, code, message }, state,
  });
  const activeIds = state.contracts.map(({ contractId }) => contractId).sort(compareStableIds);
  if (archive.worldId !== state.worldId || archive.headRevision !== state.revision
    || archive.budget.monthIndex !== monthIndex || archive.budget.targetMonthStatus !== 'next'
    || archive.budget.ledgerEntryCount !== 0
    || archive.budget.retainedLedgerSuffixCount !== state.economy.ledger
      .filter((entry) => entry.monthIndex >= monthIndex - 1).length
    || activeIds.length !== archive.budget.activeContractIdsAtMonthEntry.length
    || activeIds.some((id, index) => id !== [...archive.budget.activeContractIdsAtMonthEntry].sort(compareStableIds)[index])) {
    return rejectMonth('BUDGET_HISTORY_INCOMPLETE', 'Archive budget context is stale or does not cover the next month');
  }
  if (monthIndex > MAX_MONTH_INDEX) return rejectMonth('CALENDAR_OVERFLOW', 'The world calendar cannot advance further');
  const registry = findContentRegistry(state.content.hash);
  const content = registry?.m1Content();
  const map = registry?.m3Map();
  if (!registry || !content || !map) return rejectMonth('INVARIANT_VIOLATION', 'Pinned M4 simulation content is unavailable');
  let m4ContentPack: M4Content;
  try {
    m4ContentPack = m4Content(registry);
  } catch (error) {
    return rejectMonth('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'Invalid M4 content');
  }
  const schema = createM4WorldStateSchema(officeProvinceOverlay(state, m4ContentPack));
  const valid = schema.safeParse(state);
  if (!valid.success) return rejectMonth('INVARIANT_VIOLATION', formatIssues(valid.error.issues));

  const draft = structuredClone(state) as M4WorldState;
  const mutable = draft as unknown as WorldState;
  const monthlyId = deriveStableId('cmd', `m4-month|${state.worldId}|${monthIndex}`);
  const streams = RngStreams.fromSnapshot(draft.rng);
  const events: M4ArchiveEvent[] = [];
  const emissions = [...archive.budget.emissions];
  const push = (type: string, budgetClass: M4BudgetClass, participants: readonly M3EntityRef[], payload: object,
    contractId: string | null = null, settlementId: string | null = null, causalRefs: readonly string[] = []): M4ArchiveEvent => {
    const event = appendM4Event(draft, { type, budgetClass, participants, payload, causalRefs }, monthlyId);
    events.push(event);
    emissions.push({ budgetClass, source: 'advance', commandExecutionId: monthlyId, contractId, settlementId });
    return event;
  };
  const cref = (id: string): M3EntityRef => ({ kind: 'character', id });
  const kref = (id: string): M3EntityRef => ({ kind: 'contract', id });
  const aref = (id: string): M3EntityRef => ({ kind: 'account', id });
  const factsFor = (id: string): M3ArchivedContractFacts => {
    const facts = archive.contractFactsById?.[id];
    if (!facts || facts.headRevision !== state.revision) throw new M4MonthFailure('BUDGET_HISTORY_INCOMPLETE', `Missing archive facts for ${id}`);
    return facts;
  };
  try {
    const controlledAtStart = draft.politics.controlledCharacterId;
    const focusedAtStart = draft.focusCharacterId;
    const idleAtStart = new Set(draft.characters.filter((character) => character.status === 'living'
      && character.activeActivityId === null && character.characterId !== controlledAtStart).map((character) => character.characterId));
    const activityContracts = new Map(draft.activities.filter((activity) => 'contractId' in activity)
      .map((activity) => [activity.activityId, (activity as { contractId: string }).contractId]));
    draft.clock.monthIndex = monthIndex;
    draft.tickCount += 1;
    for (const character of draft.characters) character.ageMonths = monthIndex - character.birthMonthIndex;
    const pulse = streams.nextInt(PULSE_STREAM, 10_000);
    draft.diagnostics.lastPulse = pulse;
    const calendar = monthIndexToCalendar(monthIndex);
    push('month_advanced', 'inherited_pipeline', [], { year: calendar.year, month: calendar.month, pulse });

    const emitInherited = (raw: MonthlyEventInput): WorldEvent => {
      const event = raw as unknown as { type: string; participants: readonly string[]; causalRefs?: readonly string[]; payload: object };
      const activityId = 'activityId' in event.payload && typeof event.payload.activityId === 'string'
        ? event.payload.activityId : null;
      const contractId = activityId ? activityContracts.get(activityId) ?? null : null;
      return push(event.type, 'inherited_pipeline', event.participants.map(cref), event.payload,
        contractId, null, event.causalRefs ?? []) as unknown as WorldEvent;
    };
    progressM1Activities(mutable, content, emitInherited);

    // Health stage: recovery never emits when nothing changes, so the frozen
    // M3 parity trace is preserved for uninjured worlds.
    for (const character of [...draft.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
      const health = draft.healthByCharacterId[character.characterId];
      if (!health) throw new M4MonthFailure('INVARIANT_VIOLATION', 'Missing health entry during recovery');
      const recovered = recoverHealth(health as unknown as HealthState, character.status === 'living');
      draft.healthByCharacterId[character.characterId] = recovered.state as unknown as M4WorldState['healthByCharacterId'][string];
      if (recovered.event !== null) {
        push(recovered.event.type, 'health_monthly', [cref(character.characterId)], recovered.event.payload);
      }
    }

    // NPC escape attempts run after the health stage and before age mortality.
    for (const character of [...draft.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
      if (character.status !== 'living' || character.characterId === draft.politics.controlledCharacterId) continue;
      const health = draft.healthByCharacterId[character.characterId];
      if (!health?.captivity) continue;
      if (health.lastEscapeAttemptMonthIndex === monthIndex) continue;
      const captorId = health.captivity.captorCharacterId;
      const captor = draft.characters.find((candidate) => candidate.characterId === captorId);
      const captorHealth = draft.healthByCharacterId[captorId];
      if (!captor || !captorHealth) throw new M4MonthFailure('INVARIANT_VIOLATION', 'A captive has no resolvable captor');
      const guards = guardsFor(draft.characters, draft.healthByCharacterId, captorId);
      const rollBP = guards === 1 ? streams.nextInt(ESCAPE_STREAM, 10_000) : null;
      const outcome = escapeResult({
        captiveCharacterId: character.characterId,
        captorCharacterId: captorId,
        attemptKind: 'npc',
        captiveAgility: effectiveAttribute(
          character.attributes.agility ?? 0,
          health.injuries as unknown as Injury[],
          'agility',
        ),
        guards,
        guardAgility: guards === 1
          ? effectiveAttribute(captor.attributes.agility ?? 0, captorHealth.injuries as unknown as Injury[], 'agility')
          : 0,
        monthIndex,
        rollBP,
        lastAttemptMonthIndex: health.lastEscapeAttemptMonthIndex,
      });
      health.lastEscapeAttemptMonthIndex = monthIndex;
      if (outcome.success) {
        health.captivity = null;
        health.lastCaptivityExitMonthIndex = monthIndex;
      }
      push(outcome.event.type, 'captivity', [cref(character.characterId), cref(captorId)], outcome.event.payload);
    }

    const economyResult = settleEconomyMonth({
      state: draft.economy, monthIndex, commandExecutionId: monthlyId, historyComplete: true,
      settlements: map.settlements.map((settlement): MonthlySettlementContent => ({
        settlementId: settlement.settlementId,
        resources: settlement.economy.map(({ resourceId, productionPerMonth, consumptionPerMonth }) => ({
          resourceId: resourceId as MonthlySettlementContent['resources'][number]['resourceId'],
          productionPerMonth, consumptionPerMonth,
        })),
      })),
    });
    if (!economyResult.ok) throw new M4MonthFailure(
      economyResult.code === 'BUDGET_HISTORY_INCOMPLETE' || economyResult.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
        ? economyResult.code : 'INVARIANT_VIOLATION', `Economy settlement rejected: ${economyResult.code}`);
    draft.economy = economyResult.state;
    for (const summary of economyResult.summaries) push('settlement_month_settled', 'economy_monthly', [
      { kind: 'settlement', id: summary.settlementId }, ...draft.economy.accounts
        .filter((account) => account.kind === 'settlement' && account.settlementId === summary.settlementId)
        .map((account) => aref(account.accountId)),
    ], { settlementId: summary.settlementId, resources: summary.resources }, null, summary.settlementId);

    const settleTerminal = (contract: M4WorldState['contracts'][number], terminal: ReturnType<typeof settleContract>, deathCleanup = false): void => {
      if (!terminal.ok) throw new M4MonthFailure(
        terminal.code === 'STALE_ARCHIVE_FACTS' || terminal.code === 'ARCHIVE_FACTS_REQUIRED'
          ? 'BUDGET_HISTORY_INCOMPLETE' : terminal.code === 'CONTRACT_ALREADY_TERMINAL'
            ? terminal.code : 'INVARIANT_VIOLATION', `Contract settlement rejected: ${terminal.code}`);
      const paid = applyEconomyOperations({
        state: draft.economy, monthIndex, historyComplete: true,
        operations: [{ ...terminal.settlement.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!paid.ok) throw new M4MonthFailure(
        paid.code === 'BUDGET_HISTORY_INCOMPLETE' || paid.code === 'LEDGER_MONTH_BUDGET_EXCEEDED'
          ? paid.code : 'INVARIANT_VIOLATION', `Contract settlement operation rejected: ${paid.code}`);
      draft.economy = paid.state;
      draft.contracts = draft.contracts.filter((item) => item.contractId !== contract.contractId);
      if (!deathCleanup) {
        if (terminal.goalRequest?.kind === 'cancel_contract_goal') {
          const goal = draft.goals.find((item) => 'contractId' in item && item.contractId === contract.contractId);
          if (goal) {
            goal.status = 'cancelled';
            const actor = draft.characters.find((item) => item.characterId === goal.actorId);
            if (actor) actor.goalIds = actor.goalIds.filter((id) => id !== goal.goalId);
          }
        }
        if (terminal.activityInterruption) {
          draft.activities = draft.activities.filter((item) => item.activityId !== terminal.activityInterruption!.activityId);
          const actor = draft.characters.find((item) => item.characterId === terminal.activityInterruption!.actorId);
          if (actor) actor.activeActivityId = null;
        }
      }
      for (const item of terminal.emissions) {
        if (item.type === 'activity_interrupted') {
          push(item.type, 'contract_monthly', [cref(item.actorId), kref(item.contractId)], {
            activityId: item.activityId, actorId: item.actorId, reason: item.reason, contractId: item.contractId,
          }, item.contractId);
        } else if (item.type === 'contract_failed') {
          push(item.type, 'contract_monthly', [kref(item.contractId), cref(contract.issuerCharacterId),
            ...(contract.recipientCharacterId ? [cref(contract.recipientCharacterId)] : []),
            aref(contract.issuerAccountId), aref(contract.escrowAccountId)], {
            contractId: item.contractId, outcome: 'failed', reason: item.reason,
            settledAmount: terminal.settlement.amount, settledResourceId: terminal.settlement.resourceId,
            issuerAccountId: contract.issuerAccountId, recipientCharacterId: contract.recipientCharacterId,
            recipientAccountId: contract.recipientRewardAccountId,
          }, item.contractId);
        } else if (item.type === 'contract_completed') {
          push(item.type, 'contract_monthly', [kref(item.contractId), cref(contract.issuerCharacterId),
            cref(contract.recipientCharacterId!), aref(contract.issuerAccountId), aref(contract.recipientRewardAccountId!)], {
            contractId: item.contractId, outcome: 'completed', settledAmount: terminal.settlement.amount,
            settledResourceId: terminal.settlement.resourceId, issuerAccountId: contract.issuerAccountId,
            recipientCharacterId: contract.recipientCharacterId, recipientAccountId: contract.recipientRewardAccountId,
          }, item.contractId);
        } else {
          push(item.type, 'contract_monthly', [kref(item.contractId), aref(terminal.settlement.sourceAccountId),
            aref(terminal.settlement.destinationAccountId)], {
            contractId: item.contractId, outcome: terminal.settlement.outcome, amount: terminal.settlement.amount,
            resourceId: terminal.settlement.resourceId, sourceAccountId: terminal.settlement.sourceAccountId,
            destinationAccountId: terminal.settlement.destinationAccountId,
          }, item.contractId);
        }
      }
    };

    for (const contract of [...draft.contracts]) {
      if (contract.status !== 'accepted' || contract.objective.kind !== 'reach_province' || !contract.recipientCharacterId) continue;
      if (monthIndex > contract.deadlineMonthIndex) continue;
      const targetProvinceId = contract.objective.targetProvinceId;
      const completedGoal = draft.goals.find((goal) => 'contractId' in goal && goal.contractId === contract.contractId && goal.status === 'completed');
      const arrived = events.some((event) => event.type === 'travel_edge_arrived'
        && event.payload.characterId === contract.recipientCharacterId
        && event.payload.toLocationId === targetProvinceId);
      if (!completedGoal || !arrived) continue;
      settleTerminal(contract, settleContract({
        contract, outcome: 'completed', monthIndex, expectedRevision: state.revision,
        archiveFacts: factsFor(contract.contractId), goalAlreadyCompleted: true,
      }));
    }

    for (const contract of [...draft.contracts].sort((a, b) => compareStableIds(a.contractId, b.contractId))) {
      if (contract.deadlineMonthIndex >= monthIndex) continue;
      const activity = draft.activities.find((item) => 'contractId' in item && item.contractId === contract.contractId);
      settleTerminal(contract, settleContract({
        contract, outcome: 'failed', failureReason: 'deadline', monthIndex,
        expectedRevision: state.revision, archiveFacts: factsFor(contract.contractId),
        boundActivity: activity ? { activityId: activity.activityId, actorId: activity.actorId, contractId: contract.contractId } : null,
      }));
    }

    const authorizedAccounts = (characterId: M4WorldState['characters'][number]['characterId']) => {
      const authority = derivePoliticsAuthority({
        politics: draft.politics, characters: draft.characters,
        characterId, monthIndex,
      });
      return draft.economy.accounts.filter((account) => account.kind === 'settlement'
        && authority.permissions.includes(`account.spend:${account.settlementId}`));
    };
    for (const contract of [...draft.contracts].filter((item) => item.status === 'open')
      .sort((a, b) => compareStableIds(a.contractId, b.contractId))) {
      const objective = contract.objective;
      const candidates = draft.characters.filter((character) => character.status === 'living'
        && character.characterId !== draft.politics.controlledCharacterId
        && character.characterId !== contract.issuerCharacterId).map((character) => {
        const accounts = authorizedAccounts(character.characterId);
        const route = objective.kind === 'reach_province'
          ? findRoute(content.routeEdges, character.locationId, objective.targetProvinceId) : null;
        return {
          characterId: character.characterId, living: true, controlled: false,
          idle: character.activeActivityId === null, goalCount: character.goalIds.length,
          hasOtherTravelContract: draft.contracts.some((other) => other.contractId !== contract.contractId
            && other.status === 'accepted' && other.recipientCharacterId === character.characterId
            && other.objective.kind === 'reach_province'),
          canReachByDeadline: route?.status === 'already_at_target'
            ? monthIndex <= contract.deadlineMonthIndex
            : route?.status === 'found' && monthIndex + route.durationMonths <= contract.deadlineMonthIndex,
          authorizedAccountIds: accounts.map((account) => account.accountId),
          rewardAccountIds: accounts.filter((account) => account.resourceId === contract.rewardResourceId)
            .map((account) => account.accountId),
          sourceAccounts: accounts.filter((account) => objective.kind !== 'deliver_resource'
            || account.accountId !== objective.destinationAccountId)
            .map((account) => ({ accountId: account.accountId, resourceId: account.resourceId, balance: account.balance })),
        };
      });
      const candidate = selectNpcContractCandidate({
        objective, monthIndex,
        deadlineMonthIndex: contract.deadlineMonthIndex, candidates,
      });
      if (!candidate) continue;
      const recipient = draft.characters.find((character) => character.characterId === candidate.characterId)!;
      const accepted = acceptContract({
        contract, recipientCharacterId: recipient.characterId,
        authorizedRewardAccountIds: [candidate.rewardAccountId], recipientGoalCount: recipient.goalIds.length,
        recipientLocationId: recipient.locationId,
      });
      if (!accepted.ok) throw new M4MonthFailure('INVARIANT_VIOLATION', `NPC acceptance became invalid: ${accepted.code}`);
      draft.contracts = draft.contracts.map((item) => item.contractId === contract.contractId ? accepted.contract : item);
      const rewardAccount = draft.economy.accounts.find((account) => account.accountId === candidate.rewardAccountId)!;
      push('contract_accepted', 'contract_monthly', [cref(recipient.characterId), kref(contract.contractId), aref(rewardAccount.accountId),
        ...(rewardAccount.kind === 'settlement' ? [{ kind: 'settlement' as const, id: rewardAccount.settlementId }] : [])], {
        contractId: contract.contractId, recipientCharacterId: recipient.characterId, rewardAccountId: rewardAccount.accountId,
      }, contract.contractId);

      if (contract.objective.kind === 'reach_province') {
        const goalId = deriveStableId('goal', `${contract.contractId}|${recipient.characterId}`);
        const goal = {
          goalId, templateGoalId: contract.contractId, actorId: recipient.characterId,
          kind: 'reach_province' as const, targetProvinceId: contract.objective.targetProvinceId,
          contractId: contract.contractId, status: accepted.atTarget ? 'completed' as const : 'open' as const,
          cycleIndex: 0, progress: accepted.atTarget ? 1 : 0, createdMonthIndex: monthIndex, waitMonths: 0,
        };
        draft.goals.push(goal);
        if (accepted.atTarget) {
          const actor = draft.characters.find((item) => item.characterId === recipient.characterId)!;
          completeM3BoundGoal(actor as unknown as Character, goal as M4WorldState['goals'][number] & { kind: 'reach_province' });
          settleTerminal(accepted.contract, settleContract({
            contract: accepted.contract, outcome: 'completed', monthIndex,
            expectedRevision: state.revision, archiveFacts: factsFor(contract.contractId), goalAlreadyCompleted: true,
          }));
          continue;
        }
        const started = startContractTravel({
          contract: accepted.contract, actingCharacterId: recipient.characterId,
          character: recipient as unknown as Character, goal, routeEdges: content.routeEdges, monthIndex,
        });
        if (!started.ok) throw new M4MonthFailure('INVARIANT_VIOLATION', `NPC route became invalid: ${started.code}`);
        const request = started.activityRequest;
        const firstEdge = content.routeEdges.find((edge) => edge.edgeId === request.edgeIds[0]);
        if (!firstEdge) throw new M4MonthFailure('INVARIANT_VIOLATION', 'NPC route omitted its first edge');
        const activityId = deriveStableId('activity', `${recipient.characterId}|${contract.contractId}`);
        recipient.goalIds = [...recipient.goalIds, goalId].sort(compareStableIds);
        recipient.activeActivityId = activityId;
        draft.activities.push({
          activityId, actorId: recipient.characterId, goalId, targetId: request.targetProvinceId,
          startMonthIndex: monthIndex, durationMonths: request.durationMonths, remainingMonths: request.durationMonths,
          progress: 0, status: 'active', outcome: null, interruptionPolicy: 'contract_terminal', resourceReservations: [],
          kind: 'travel', edgeIds: [...request.edgeIds], currentLegIndex: 0, currentLegRemaining: firstEdge.durationMonths,
          contractId: contract.contractId,
        } as unknown as M4WorldState['activities'][number]);
        activityContracts.set(activityId, contract.contractId);
        push('activity_started', 'contract_monthly', [cref(recipient.characterId), kref(contract.contractId),
          { kind: 'province', id: request.targetProvinceId }], {
          characterId: recipient.characterId, goalId, activityId, kind: 'travel', targetId: request.targetProvinceId,
        }, contract.contractId);
        continue;
      }

      const deliveryId = deriveStableId('delivery', `${contract.contractId}|npc|${monthIndex}`);
      const contractFacts = factsFor(contract.contractId);
      const prepared = prepareContractDelivery({
        contract: accepted.contract, contractId: contract.contractId,
        actingCharacterId: recipient.characterId, sourceAccountId: candidate.sourceAccountId!,
        destinationAccountId: contract.objective.destinationAccountId, resourceId: contract.objective.resourceId,
        requested: contract.objective.quantity, deliveryId, monthIndex, expectedRevision: state.revision, archiveFacts: contractFacts,
      });
      if (!prepared.ok || prepared.duplicate || !prepared.economyOperation) {
        throw new M4MonthFailure('INVARIANT_VIOLATION', `NPC delivery changed after selection: ${prepared.ok ? 'duplicate' : prepared.code}`);
      }
      const moved = applyEconomyOperations({
        state: draft.economy, monthIndex, historyComplete: true,
        operations: [{ ...prepared.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!moved.ok || !moved.transfers[0]) throw new M4MonthFailure('INVARIANT_VIOLATION',
        `NPC delivery transfer failed after stock selection: ${moved.ok ? 'no transfer effect' : moved.code}`);
      const delivery = applyContractDeliveryEffect({
        prepared: prepared.prepared!, effect: moved.transfers[0],
        monthIndex, expectedRevision: state.revision, archiveFacts: contractFacts,
      });
      if (!delivery.ok || !delivery.settlement) throw new M4MonthFailure('INVARIANT_VIOLATION', 'NPC delivery did not complete in one transaction');
      const paid = applyEconomyOperations({
        state: moved.state, monthIndex, historyComplete: true,
        operations: [{ ...delivery.settlement.economyOperation, commandExecutionId: monthlyId }],
      });
      if (!paid.ok) throw new M4MonthFailure('INVARIANT_VIOLATION', 'NPC escrow payment failed');
      draft.economy = paid.state;
      draft.contracts = draft.contracts.filter((item) => item.contractId !== contract.contractId);
      const transfer = moved.transfers[0];
      push('resources_transferred', 'contract_monthly', [cref(recipient.characterId), kref(contract.contractId),
        aref(transfer.sourceAccountId), aref(transfer.destinationAccountId)], {
        sourceAccountId: transfer.sourceAccountId, destinationAccountId: transfer.destinationAccountId,
        resourceId: transfer.resourceId, requested: transfer.requested, transferred: transfer.transferred,
        shortfall: transfer.shortfall, contractId: contract.contractId, deliveryId, receiptFingerprint: delivery.receiptFingerprint,
      }, contract.contractId);
      push('contract_delivery_progressed', 'contract_monthly', [cref(recipient.characterId), kref(contract.contractId)], {
        contractId: contract.contractId, deliveryId, requested: delivery.progress.requested,
        transferred: delivery.progress.transferred, shortfall: delivery.progress.shortfall,
        cumulativeDelivered: delivery.progress.cumulativeDelivered,
      }, contract.contractId);
      push('contract_completed', 'contract_monthly', [cref(contract.issuerCharacterId), cref(recipient.characterId),
        kref(contract.contractId), aref(contract.issuerAccountId), aref(accepted.contract.recipientRewardAccountId!)], {
        contractId: contract.contractId, outcome: 'completed', settledAmount: delivery.settlement.amount,
        settledResourceId: delivery.settlement.resourceId, issuerAccountId: contract.issuerAccountId,
        recipientCharacterId: recipient.characterId, recipientAccountId: accepted.contract.recipientRewardAccountId,
      }, contract.contractId);
      push('contract_settled', 'contract_monthly', [kref(contract.contractId), aref(delivery.settlement.sourceAccountId),
        aref(delivery.settlement.destinationAccountId)], {
        contractId: contract.contractId, outcome: 'completed', amount: delivery.settlement.amount,
        resourceId: delivery.settlement.resourceId, sourceAccountId: delivery.settlement.sourceAccountId,
        destinationAccountId: delivery.settlement.destinationAccountId,
      }, contract.contractId);
    }

    resolveM1Mortality(mutable, streams, content.m2Rules, emitInherited, {
      beforeCharacterDied: ({ characterId }) => {
        const deathContractRefs: string[] = [];
        for (const contract of [...draft.contracts].filter((item) => item.status === 'accepted'
          && item.recipientCharacterId === characterId).sort((a, b) => compareStableIds(a.contractId, b.contractId))) {
          const activity = draft.activities.find((item) => 'contractId' in item && item.contractId === contract.contractId);
          const before = events.length;
          settleTerminal(contract, settleContract({
            contract, outcome: 'failed', failureReason: 'recipient_death', monthIndex,
            expectedRevision: state.revision, archiveFacts: factsFor(contract.contractId),
            boundActivity: activity ? { activityId: activity.activityId, actorId: activity.actorId, contractId: contract.contractId } : null,
          }), true);
          deathContractRefs.push(...events.slice(before).map((event) => event.id));
        }
        for (const captive of [...draft.characters].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
          const health = draft.healthByCharacterId[captive.characterId];
          if (!health?.captivity || health.captivity.captorCharacterId !== characterId) continue;
          const captorId = health.captivity.captorCharacterId;
          const released = releaseCaptive(health as unknown as HealthState, 'captor_died', monthIndex);
          draft.healthByCharacterId[captive.characterId] = released.state as unknown as M4WorldState['healthByCharacterId'][string];
          if (released.event !== null) {
            const event = push(released.event.type, 'captivity', [cref(captive.characterId), cref(captorId)], released.event.payload);
            deathContractRefs.push(event.id);
          }
        }
        return { causalRefs: deathContractRefs };
      },
    });

    // Death cleanup: a dead character keeps zero health, no injuries and no
    // captivity whether or not the monthly injury stage touched them.
    for (const character of draft.characters) {
      if (character.status !== 'deceased') continue;
      const health = draft.healthByCharacterId[character.characterId];
      if (!health) continue;
      draft.healthByCharacterId[character.characterId] = recoverHealth(
        health as unknown as HealthState,
        false,
      ).state as unknown as M4WorldState['healthByCharacterId'][string];
    }

    const affected = state.characters.filter((character) => character.status === 'living'
      && draft.characters.find((item) => item.characterId === character.characterId)?.status !== 'living')
      .map((character) => character.characterId);
    const politics = resolvePoliticsMonth({
      politics: draft.politics,
      characters: draft.characters.map(({ characterId, status, birthMonthIndex }) => ({ characterId, status, birthMonthIndex })),
      parentage: draft.parentage, completedTeachings: draft.completedTeachings, monthIndex, affectedCharacterIds: affected,
    });
    if (!politics.ok) throw new M4MonthFailure('MONTH_EVENT_BUDGET_EXCEEDED', 'Politics monthly budget exceeded');
    draft.politics = politics.politics;
    for (const event of politics.events) {
      if (event.type === 'delegation_revoked') {
        const payload = event.payload as {
          delegationId: string; officeId: string; grantorId: string; delegateId: string;
          permissions: readonly string[]; expiresMonthIndex: number | null; reason: 'explicit' | 'death' | 'expiry';
        };
        push(event.type, event.budgetClass, [
          { kind: 'office', id: payload.officeId },
          cref(payload.grantorId),
          cref(payload.delegateId),
          { kind: 'delegation', id: payload.delegationId },
        ], payload);
        continue;
      }
      push(event.type, event.budgetClass, event.participants, event.payload);
    }

    if (draft.politics.controlledCharacterId !== null) idleAtStart.delete(draft.politics.controlledCharacterId);
    runM1IdleDecisions(mutable, content, streams, idleAtStart, emitInherited, { allowTravelStarts: false });
    draft.rng = streams.snapshot();
    const eventBudget = checkM4EventBudget({
      monthIndex, historyComplete: true,
      unclassifiedLegacyEvents: archive.budget.unclassifiedLegacyEvents,
      emissions,
    });
    if (!eventBudget.ok) throw new M4MonthFailure(eventBudget.code, 'The month exceeds the M4 event budget');
    const monthLedgerCount = draft.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length;
    const retainedSuffixCount = draft.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length;
    if (!checkM3LedgerMonthBudget(monthIndex, monthLedgerCount, true).ok
      || !checkM3LedgerDetailSuffixBudget(monthIndex, retainedSuffixCount, true).ok) {
      throw new M4MonthFailure('LEDGER_MONTH_BUDGET_EXCEEDED', 'The month exceeds the M4 ledger budget');
    }
    draft.revision += 1;
    rebuildCurrentMonthCounters(draft);
    draft.currentMonthBirthCount = events.filter((event) => event.type === 'character_born').length;
    draft.currentMonthCommandExecutionIds = [monthlyId as unknown as CommandId];
    draft.commandLog.push({
      commandId: monthlyId as unknown as CommandId,
      fingerprint: hashCanonical({ kind: 'advance_m4_month', monthIndex }),
      revisionAfter: draft.revision,
      monthsAdvanced: 1,
    });
    if (draft.commandLog.length > MAX_COMMAND_LOG) draft.commandLog.splice(0, draft.commandLog.length - MAX_COMMAND_LOG);
    schema.parse(draft);

    const controlledDied = controlledAtStart !== null && affected.includes(controlledAtStart);
    const focusedDied = focusedAtStart !== null && affected.includes(focusedAtStart);
    if (input.interruptionPolicy === 'important-events' && (controlledDied || focusedDied)) {
      const deceasedId = controlledDied ? controlledAtStart! : focusedAtStart!;
      const death = events.find((event) => event.type === 'character_died'
        && (event as { payload: { characterId?: string } }).payload.characterId === deceasedId);
      if (death) {
        return {
          result: {
            status: 'interrupted', monthIndex, revision: draft.revision,
            pauseReason: controlledDied ? 'CONTROLLED_CHARACTER_DIED' : 'FOCUSED_CHARACTER_DIED',
            eventId: death.id, events,
          },
          state: draft,
        };
      }
    }
    return { result: { status: 'applied', monthIndex, revision: draft.revision, events }, state: draft };
  } catch (error) {
    if (error instanceof M4MonthFailure) return rejectMonth(error.code, error.message);
    return rejectMonth('INVARIANT_VIOLATION', error instanceof Error ? error.message : 'M4 monthly transaction failed');
  }
}
