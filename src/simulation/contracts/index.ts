import type { M3ArchivedContractFacts } from '../../persistence/m3Store';
import { isMonthIndex } from '../core/clock';
import { M3_MAX_ACTIVE_CONTRACTS } from '../core/m3Budget';
import type { M3RejectionCode } from '../core/commands';
import { hashCanonical } from '../core/hash';
import { compareStableIds, deriveStableId } from '../core/ids';
import { MAX_GOALS_PER_CHARACTER, type M3WorldState } from '../core/types';
import { authorizePoliticsCommand } from '../politics/authority';
import type { EconomyOperation, EconomyResourceId, EconomyTransferEffect } from '../economy';
import { findRoute } from '../travel/pathfinding';
import type { M1RouteEdge } from '../core/registry';

export type Contract = M3WorldState['contracts'][number];
type ActorId = Contract['issuerCharacterId'];

/**
 * Result codes this pure contract reducer can return. Codes already frozen in
 * the shared M3 rejection union are reused verbatim; the rest are local to the
 * contract transition surface so callers cannot silently accept a new string.
 */
type FrozenContractRejectionCode = Extract<M3RejectionCode,
  | 'ACTIVE_CONTRACT_CAP'
  | 'GOAL_CAPACITY'
  | 'NO_REWARD_ACCOUNT'
  | 'DELIVERY_ID_REUSED'
  | 'CONTROLLED_ACTOR_MISMATCH'
  | 'OFFICE_PERMISSION_DENIED'
  | 'CONTRACT_ALREADY_TERMINAL'
  | 'DELIVERY_EXCEEDS_REMAINING'>;

export type ContractRejectionCode = FrozenContractRejectionCode
  | 'INVALID_CONTRACT'
  | 'INVALID_MONTH'
  | 'INVALID_ISSUER_ACCOUNT'
  | 'RESOURCE_MISMATCH'
  | 'INVALID_DELIVERY_DESTINATION'
  | 'CONTRACT_ID_REUSED'
  | 'CONTRACT_NOT_OPEN'
  | 'INVALID_RECIPIENT'
  | 'CONTRACT_NOT_ACCEPTED'
  | 'CONTRACT_GOAL_MISSING'
  | 'CHARACTER_NOT_LIVING'
  | 'CHARACTER_BUSY'
  | 'CONTRACT_EXPIRED'
  | 'DEADLINE_UNREACHABLE'
  | 'NO_ROUTE'
  | 'ALREADY_AT_TARGET'
  | 'STALE_ARCHIVE_FACTS'
  | 'ARCHIVE_FACTS_REQUIRED'
  | 'ARCHIVE_FACTS_MISMATCH'
  | 'CANCELLATION_NOT_AUTHORIZED'
  | 'CONTRACT_NOT_DELIVERABLE'
  | 'INVALID_TRANSFER'
  | 'INVALID_DELIVERY_RECEIPT';

export type ContractResult<T> = ({ readonly ok: true } & T)
  | { readonly ok: false; readonly code: ContractRejectionCode };

export type ContractGoalRequest = {
  readonly kind: 'create_contract_goal';
  readonly contractId: string;
  readonly actorId: ActorId;
  readonly targetProvinceId: string;
};

export type ContractGoalCompletionRequest = {
  readonly kind: 'complete_contract_goal';
  readonly contractId: string;
  readonly actorId: ActorId;
};

export type ContractGoalCancelRequest = {
  readonly kind: 'cancel_contract_goal';
  readonly contractId: string;
  readonly actorId: ActorId;
};

export type ContractActivityBinding = {
  readonly activityId: string;
  readonly actorId: ActorId;
  readonly contractId: string;
};

/**
 * Typed operation for the character owner to stop a contract-bound travel
 * activity before the contract terminal event is emitted.
 */
export type ContractActivityInterruption = {
  readonly kind: 'interrupt_contract_activity';
  readonly contractId: string;
  readonly activityId: string;
  readonly actorId: ActorId;
  readonly reason: 'CONTRACT_TERMINAL';
};

/**
 * Ordered emission plan for the events a terminal transition produces.
 * `layer` names the owner that emits the event: the character owner emits the
 * optional bound-travel interruption first, and the contract owner emits the
 * outcome event then the settlement event. Goal create/complete/cancel travel
 * through their own typed requests and are not part of this event plan.
 */
export type ContractTerminalEmission =
  | {
      readonly layer: 'character';
      readonly type: 'activity_interrupted';
      readonly contractId: string;
      readonly activityId: string;
      readonly actorId: ActorId;
      readonly reason: 'CONTRACT_TERMINAL';
    }
  | {
      readonly layer: 'contract';
      readonly type: 'contract_failed';
      readonly contractId: string;
      readonly outcome: 'failed';
      readonly reason: 'deadline' | 'recipient_death';
    }
  | {
      readonly layer: 'contract';
      readonly type: 'contract_completed' | 'contract_cancelled';
      readonly contractId: string;
      readonly outcome: 'completed' | 'cancelled';
    }
  | {
      readonly layer: 'contract';
      readonly type: 'contract_settled';
      readonly contractId: string;
      readonly outcome: ContractSettlementRequest['outcome'];
    };

export function contractDeliveryFingerprint(input: {
  readonly actingCharacterId: ActorId;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: EconomyResourceId;
  readonly quantity: number;
}): string {
  return hashCanonical(input);
}

export interface ContractNpcCandidate {
  readonly characterId: ActorId;
  readonly living: boolean;
  readonly controlled: boolean;
  readonly idle: boolean;
  readonly goalCount: number;
  readonly hasOtherTravelContract: boolean;
  readonly canReachByDeadline: boolean;
  readonly authorizedAccountIds: readonly string[];
  readonly rewardAccountIds: readonly string[];
  readonly sourceAccounts: readonly {
    readonly accountId: string;
    readonly resourceId: EconomyResourceId;
    readonly balance: number;
  }[];
}

export function selectNpcContractCandidate(input: {
  readonly objective: Contract['objective'];
  readonly monthIndex: number;
  readonly deadlineMonthIndex: number;
  readonly candidates: readonly ContractNpcCandidate[];
}): { readonly characterId: ActorId; readonly sourceAccountId: string | null; readonly rewardAccountId: string } | null {
  // Contracts remain available through deadline month D and expire at D+1.
  if (input.monthIndex > input.deadlineMonthIndex) return null;
  const objective = input.objective;
  for (const candidate of [...input.candidates].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
    if (!candidate.living || candidate.controlled) continue;
    const rewardAccountId = [...candidate.rewardAccountIds].sort(compareStableIds)[0];
    if (!rewardAccountId) continue;
    if (objective.kind === 'reach_province') {
      if (!candidate.idle || candidate.goalCount >= MAX_GOALS_PER_CHARACTER || candidate.hasOtherTravelContract
        || !candidate.canReachByDeadline) continue;
      return { characterId: candidate.characterId, sourceAccountId: null, rewardAccountId };
    }
    if (objective.kind !== 'deliver_resource') continue;
    const sourceAccountId = candidate.sourceAccounts
      .filter((account) => account.resourceId === objective.resourceId
        && account.balance >= objective.quantity
        && candidate.authorizedAccountIds.includes(account.accountId))
      .map((account) => account.accountId)
      .sort(compareStableIds)[0];
    if (sourceAccountId) return { characterId: candidate.characterId, sourceAccountId, rewardAccountId };
  }
  return null;
}

interface ContractSettlementFields {
  readonly contractId: string;
  readonly amount: number;
  readonly resourceId: EconomyResourceId;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly economyOperation: Extract<EconomyOperation, { kind: 'escrow_payment' | 'escrow_refund' }>;
}

export type ContractSettlementRequest = ContractSettlementFields & (
  | { readonly outcome: 'failed'; readonly reason: 'deadline' | 'recipient_death' }
  | { readonly outcome: 'completed' | 'cancelled' }
);

export interface ContractTerminalResult {
  readonly settlement: ContractSettlementRequest;
  readonly goalRequest: ContractGoalCompletionRequest | ContractGoalCancelRequest | null;
  readonly activityInterruption: ContractActivityInterruption | null;
  readonly emissions: readonly ContractTerminalEmission[];
}

const preparedDeliveryBrand: unique symbol = Symbol('PreparedContractDelivery');

export interface PreparedContractDelivery {
  readonly [preparedDeliveryBrand]: true;
  readonly contract: Contract;
  readonly contractId: string;
  readonly actingCharacterId: ActorId;
  readonly deliveryId: string;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: EconomyResourceId;
  readonly requested: number;
  readonly remainingQuantity: number;
  readonly receiptFingerprint: string;
}

export function createContract(input: {
  readonly state: Pick<M3WorldState, 'worldId' | 'contracts' | 'characters' | 'politics' | 'economy'>;
  readonly commandId: string;
  readonly commandExecutionId: string;
  readonly actingCharacterId: ActorId;
  readonly issuerAccountId: string;
  readonly objective: Contract['objective'];
  readonly deadlineMonthIndex: number;
  readonly monthIndex: number;
  readonly rewardResourceId: EconomyResourceId;
  readonly rewardQuantity: number;
  readonly authorizationMode?: 'public' | 'monthly';
}): ContractResult<{
  readonly contract: Contract;
  readonly economyOperation: Extract<EconomyOperation, { kind: 'escrow_deposit' }>;
  readonly event: { readonly type: 'contract_created'; readonly payload: Record<string, unknown> };
}> {
  const objective = input.objective;
  if (input.state.contracts.length >= M3_MAX_ACTIVE_CONTRACTS) return { ok: false, code: 'ACTIVE_CONTRACT_CAP' };
  if (!Number.isInteger(input.rewardQuantity) || input.rewardQuantity < 1 || input.rewardQuantity > 1_000_000_000
    || !isMonthIndex(input.monthIndex) || !isMonthIndex(input.deadlineMonthIndex)
    || input.deadlineMonthIndex < input.monthIndex) {
    return { ok: false, code: 'INVALID_CONTRACT' };
  }
  if (objective.kind === 'deliver_resource'
    && (!Number.isInteger(objective.quantity) || objective.quantity < 1 || objective.quantity > 1_000_000_000)) {
    return { ok: false, code: 'INVALID_CONTRACT' };
  }
  const issuerAccount = input.state.economy.accounts.find((account) => account.accountId === input.issuerAccountId);
  if (!issuerAccount || issuerAccount.kind !== 'settlement') return { ok: false, code: 'INVALID_ISSUER_ACCOUNT' };
  const authority = authorizePoliticsCommand({
    politics: input.state.politics,
    characters: input.state.characters,
    actingCharacterId: input.actingCharacterId,
    monthIndex: input.monthIndex,
    mode: input.authorizationMode ?? 'public',
    requiredPermission: `contract.issue:${issuerAccount.settlementId}`,
  });
  if (!authority.ok) return authority;
  if (!authority.authority.permissions.includes(`account.spend:${issuerAccount.settlementId}`)) {
    return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  }
  const grantingOfficeIds = input.state.politics.offices
    .filter((office) => office.settlementId === issuerAccount.settlementId && (
      office.holderId === input.actingCharacterId
      || input.state.politics.delegations.some((delegation) => delegation.officeId === office.officeId
        && delegation.delegateId === input.actingCharacterId
        && (delegation.expiresMonthIndex === null || delegation.expiresMonthIndex >= input.monthIndex)
        && delegation.permissions.includes(`contract.issue:${issuerAccount.settlementId}`)
        && delegation.permissions.includes(`account.spend:${issuerAccount.settlementId}`))
    ))
    .map((office) => office.officeId)
    .sort(compareStableIds);
  if (grantingOfficeIds.length === 0) return { ok: false, code: 'OFFICE_PERMISSION_DENIED' };
  if (issuerAccount.resourceId !== input.rewardResourceId) return { ok: false, code: 'RESOURCE_MISMATCH' };
  if (objective.kind === 'deliver_resource') {
    const destination = input.state.economy.accounts.find((account) => account.accountId === objective.destinationAccountId);
    if (!destination || destination.kind !== 'settlement' || destination.accountId === issuerAccount.accountId
      || destination.resourceId !== objective.resourceId) return { ok: false, code: 'INVALID_DELIVERY_DESTINATION' };
  }
  const contractId = deriveStableId('contract', `${input.state.worldId}|${input.commandId}`);
  if (input.state.contracts.some((contract) => contract.contractId === contractId)) return { ok: false, code: 'CONTRACT_ID_REUSED' };
  const contract: Contract = {
    contractId,
    issuerCharacterId: input.actingCharacterId,
    issuerOfficeId: grantingOfficeIds[0]!,
    issuerAccountId: issuerAccount.accountId,
    recipientCharacterId: null,
    recipientRewardAccountId: null,
    escrowAccountId: deriveStableId('account', `escrow|${contractId}|${input.rewardResourceId}`),
    objective,
    deadlineMonthIndex: input.deadlineMonthIndex,
    rewardResourceId: input.rewardResourceId,
    rewardQuantity: input.rewardQuantity,
    status: 'open',
    deliveredQuantity: 0,
  };
  return {
    ok: true,
    contract,
    economyOperation: {
      kind: 'escrow_deposit',
      contractId,
      resourceId: input.rewardResourceId,
      sourceAccountId: issuerAccount.accountId,
      amount: input.rewardQuantity,
      commandExecutionId: input.commandExecutionId,
    },
    event: {
      type: 'contract_created',
      payload: {
        contractId,
        issuerCharacterId: input.actingCharacterId,
        issuerOfficeId: contract.issuerOfficeId,
        issuerAccountId: contract.issuerAccountId,
        escrowAccountId: contract.escrowAccountId,
        objective: contract.objective,
        deadlineMonthIndex: contract.deadlineMonthIndex,
        rewardResourceId: contract.rewardResourceId,
        rewardQuantity: contract.rewardQuantity,
      },
    },
  };
}

export function acceptContract(input: {
  readonly contract: Contract;
  readonly recipientCharacterId: ActorId;
  readonly authorizedRewardAccountIds: readonly string[];
  readonly recipientGoalCount: number;
  readonly recipientLocationId: string;
}): ContractResult<{
  readonly contract: Contract;
  readonly goalRequest: ContractGoalRequest | null;
  readonly atTarget: boolean;
  readonly goalCompletionRequest: ContractGoalCompletionRequest | null;
}> {
  if (input.contract.status !== 'open') return { ok: false, code: 'CONTRACT_NOT_OPEN' };
  if (input.recipientCharacterId === input.contract.issuerCharacterId) {
    return { ok: false, code: 'INVALID_RECIPIENT' };
  }
  if (input.contract.objective.kind === 'reach_province'
    && (!Number.isInteger(input.recipientGoalCount)
      || input.recipientGoalCount < 0
      || input.recipientGoalCount >= MAX_GOALS_PER_CHARACTER)) {
    return { ok: false, code: 'GOAL_CAPACITY' };
  }
  const recipientRewardAccountId = [...input.authorizedRewardAccountIds].sort(compareStableIds)[0];
  if (!recipientRewardAccountId) return { ok: false, code: 'NO_REWARD_ACCOUNT' };
  const contract: Contract = {
    ...input.contract,
    status: 'accepted',
    recipientCharacterId: input.recipientCharacterId,
    recipientRewardAccountId,
  };
  const atTarget = contract.objective.kind === 'reach_province'
    && input.recipientLocationId === contract.objective.targetProvinceId;
  return {
    ok: true,
    contract,
    goalRequest: contract.objective.kind === 'reach_province' ? {
      kind: 'create_contract_goal',
      contractId: contract.contractId,
      actorId: input.recipientCharacterId,
      targetProvinceId: contract.objective.targetProvinceId,
    } : null,
    atTarget,
    goalCompletionRequest: atTarget ? {
      kind: 'complete_contract_goal',
      contractId: contract.contractId,
      actorId: input.recipientCharacterId,
    } : null,
  };
}

export function startContractTravel(input: {
  readonly contract: Contract;
  readonly actingCharacterId: ActorId;
  readonly character: Pick<M3WorldState['characters'][number], 'characterId' | 'status' | 'locationId' | 'activeActivityId'>;
  readonly goal: M3WorldState['goals'][number] | null;
  readonly routeEdges: readonly M1RouteEdge[];
  readonly monthIndex: number;
}): ContractResult<{
  readonly activityRequest: {
    readonly kind: 'start_contract_travel';
    readonly contractId: string;
    readonly actorId: ActorId;
    readonly goalId: string;
    readonly targetProvinceId: string;
    readonly edgeIds: readonly string[];
    readonly durationMonths: number;
  };
}> {
  const contract = input.contract;
  if (!isMonthIndex(input.monthIndex)) return { ok: false, code: 'INVALID_MONTH' };
  if (contract.status !== 'accepted' || contract.objective.kind !== 'reach_province'
    || contract.recipientCharacterId !== input.actingCharacterId || input.character.characterId !== input.actingCharacterId) {
    return { ok: false, code: 'CONTRACT_NOT_ACCEPTED' };
  }
  const goal = input.goal;
  if (!goal || goal.kind !== 'reach_province' || goal.contractId !== contract.contractId
    || goal.actorId !== input.actingCharacterId || goal.targetProvinceId !== contract.objective.targetProvinceId || goal.status !== 'open') {
    return { ok: false, code: 'CONTRACT_GOAL_MISSING' };
  }
  if (input.character.status !== 'living') return { ok: false, code: 'CHARACTER_NOT_LIVING' };
  if (input.character.activeActivityId !== null) return { ok: false, code: 'CHARACTER_BUSY' };
  if (input.monthIndex > contract.deadlineMonthIndex) return { ok: false, code: 'CONTRACT_EXPIRED' };
  const route = findRoute(input.routeEdges, input.character.locationId, contract.objective.targetProvinceId);
  if (route.status === 'unreachable') return { ok: false, code: route.reason };
  if (route.status === 'already_at_target') return { ok: false, code: route.reason };
  if (input.monthIndex + route.durationMonths > contract.deadlineMonthIndex) {
    return { ok: false, code: 'DEADLINE_UNREACHABLE' };
  }
  return {
    ok: true,
    activityRequest: {
      kind: 'start_contract_travel',
      contractId: contract.contractId,
      actorId: input.actingCharacterId,
      goalId: goal.goalId,
      targetProvinceId: contract.objective.targetProvinceId,
      edgeIds: route.edgeIds,
      durationMonths: route.durationMonths,
    },
  };
}

export function matchesContractArrival(input: {
  readonly contract: Contract;
  readonly contractId: string;
  readonly actorId: ActorId;
  readonly targetProvinceId: string;
  readonly monthIndex: number;
}): boolean {
  return isMonthIndex(input.monthIndex)
    && input.contract.status === 'accepted'
    && input.contract.contractId === input.contractId
    && input.contract.recipientCharacterId === input.actorId
    && input.contract.objective.kind === 'reach_province'
    && input.contract.objective.targetProvinceId === input.targetProvinceId
    && input.monthIndex <= input.contract.deadlineMonthIndex;
}

function terminalEmissions(input: {
  readonly contract: Contract;
  readonly settlement: ContractSettlementRequest;
  readonly activityInterruption: ContractActivityInterruption | null;
}): readonly ContractTerminalEmission[] {
  const emissions: ContractTerminalEmission[] = [];
  if (input.activityInterruption) {
    emissions.push({
      layer: 'character',
      type: 'activity_interrupted',
      contractId: input.contract.contractId,
      activityId: input.activityInterruption.activityId,
      actorId: input.activityInterruption.actorId,
      reason: 'CONTRACT_TERMINAL',
    });
  }
  if (input.settlement.outcome === 'failed') {
    emissions.push({
      layer: 'contract',
      type: 'contract_failed',
      contractId: input.contract.contractId,
      outcome: 'failed',
      reason: input.settlement.reason,
    });
  } else {
    emissions.push({
      layer: 'contract',
      type: input.settlement.outcome === 'completed' ? 'contract_completed' : 'contract_cancelled',
      contractId: input.contract.contractId,
      outcome: input.settlement.outcome,
    });
  }
  emissions.push({
    layer: 'contract',
    type: 'contract_settled',
    contractId: input.contract.contractId,
    outcome: input.settlement.outcome,
  });
  return emissions;
}

function contractActivityInterruption(
  contract: Contract,
  binding: ContractActivityBinding | null | undefined,
  outcome: ContractSettlementRequest['outcome'],
): ContractResult<{ readonly result: ContractActivityInterruption | null }> {
  if (!binding || outcome === 'completed') return { ok: true, result: null };
  if (binding.contractId !== contract.contractId
    || contract.recipientCharacterId !== binding.actorId
    || contract.objective.kind !== 'reach_province') {
    return { ok: false, code: 'INVALID_CONTRACT' };
  }
  return {
    ok: true,
    result: {
      kind: 'interrupt_contract_activity',
      contractId: contract.contractId,
      activityId: binding.activityId,
      actorId: binding.actorId,
      reason: 'CONTRACT_TERMINAL',
    },
  };
}

export function settleContract(input: {
  readonly contract: Contract;
  readonly outcome: ContractSettlementRequest['outcome'];
  readonly failureReason?: 'deadline' | 'recipient_death';
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFacts: M3ArchivedContractFacts;
  readonly boundActivity?: ContractActivityBinding | null;
  /**
   * Set when the caller already applied the bound goal completion, for the
   * at-target acceptance and inherited arrival paths. Leave unset when the
   * terminal transition is the only place that completes the goal.
   */
  readonly goalAlreadyCompleted?: boolean;
}): ContractResult<{
  readonly contract: null;
  readonly settlement: ContractSettlementRequest;
  readonly goalRequest: ContractTerminalResult['goalRequest'];
  readonly activityInterruption: ContractActivityInterruption | null;
  readonly emissions: readonly ContractTerminalEmission[];
}> {
  if (input.archiveFacts.headRevision !== input.expectedRevision) return { ok: false, code: 'STALE_ARCHIVE_FACTS' };
  const archivedTerminal = input.archiveFacts.terminalSettlement;
  if (archivedTerminal && archivedTerminal.payload.contractId !== input.contract.contractId) {
    return { ok: false, code: 'ARCHIVE_FACTS_MISMATCH' };
  }
  if (archivedTerminal) return { ok: false, code: 'CONTRACT_ALREADY_TERMINAL' };
  if (!isMonthIndex(input.monthIndex)) return { ok: false, code: 'INVALID_MONTH' };
  if (input.outcome === 'completed') {
    if (input.contract.status !== 'accepted') return { ok: false, code: 'CONTRACT_NOT_ACCEPTED' };
    // The deadline month is inclusive; completion is rejected starting at D+1.
    if (input.monthIndex > input.contract.deadlineMonthIndex) return { ok: false, code: 'CONTRACT_EXPIRED' };
    // Only progress the economy owner actually applied can release the escrow.
    if (input.contract.objective.kind === 'deliver_resource'
      && input.contract.deliveredQuantity !== input.contract.objective.quantity) {
      return { ok: false, code: 'CONTRACT_NOT_DELIVERABLE' };
    }
  }
  const successful = input.outcome === 'completed';
  const destinationAccountId = successful
    ? input.contract.recipientRewardAccountId
    : input.contract.issuerAccountId;
  if (!destinationAccountId) return { ok: false, code: 'CONTRACT_NOT_ACCEPTED' };
  const interruption = contractActivityInterruption(input.contract, input.boundActivity, input.outcome);
  if (!interruption.ok) return interruption;
  const goalRequest: ContractTerminalResult['goalRequest'] = input.contract.objective.kind === 'reach_province'
    && input.contract.recipientCharacterId !== null
    ? successful
      ? input.goalAlreadyCompleted
        ? null
        : {
            kind: 'complete_contract_goal',
            contractId: input.contract.contractId,
            actorId: input.contract.recipientCharacterId,
          }
      : {
          kind: 'cancel_contract_goal',
          contractId: input.contract.contractId,
          actorId: input.contract.recipientCharacterId,
        }
    : null;
  const settlementFields: ContractSettlementFields = {
    contractId: input.contract.contractId,
    amount: input.contract.rewardQuantity,
    resourceId: input.contract.rewardResourceId,
    sourceAccountId: input.contract.escrowAccountId,
    destinationAccountId,
    economyOperation: {
      kind: successful ? 'escrow_payment' : 'escrow_refund',
      contractId: input.contract.contractId,
      resourceId: input.contract.rewardResourceId,
      destinationAccountId,
      commandExecutionId: null,
    },
  };
  const settlement: ContractSettlementRequest = input.outcome === 'failed'
    ? { ...settlementFields, outcome: 'failed', reason: input.failureReason ?? 'deadline' }
    : { ...settlementFields, outcome: input.outcome };
  const activityInterruption = interruption.result;
  return {
    ok: true,
    contract: null,
    settlement,
    goalRequest,
    activityInterruption,
    emissions: terminalEmissions({
      contract: input.contract,
      settlement,
      activityInterruption,
    }),
  };
}

export function cancelContract(input: {
  readonly contract: Contract;
  readonly actingCharacterId: ActorId;
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFacts: M3ArchivedContractFacts;
  readonly boundActivity?: ContractActivityBinding | null;
}): ContractResult<{
  readonly contract: null;
  readonly settlement: ContractSettlementRequest;
  readonly goalRequest: ContractGoalCancelRequest | null;
  readonly activityInterruption: ContractActivityInterruption | null;
  readonly emissions: readonly ContractTerminalEmission[];
  readonly event: {
    readonly type: 'contract_cancelled';
    readonly payload: {
      readonly contractId: string;
      readonly outcome: 'cancelled';
      readonly reason: 'issuer_request' | 'recipient_request';
      readonly cancelledByCharacterId: ActorId;
      readonly settledAmount: number;
      readonly settledResourceId: EconomyResourceId;
      readonly issuerAccountId: string;
      readonly recipientCharacterId: ActorId | null;
      readonly recipientAccountId: string | null;
    };
  };
}> {
  const isIssuer = input.actingCharacterId === input.contract.issuerCharacterId;
  const isRecipient = input.contract.status === 'accepted' && input.actingCharacterId === input.contract.recipientCharacterId;
  if (!isIssuer && !isRecipient) return { ok: false, code: 'CANCELLATION_NOT_AUTHORIZED' };
  const result = settleContract({
    contract: input.contract,
    outcome: 'cancelled',
    monthIndex: input.monthIndex,
    expectedRevision: input.expectedRevision,
    archiveFacts: input.archiveFacts,
    boundActivity: input.boundActivity,
  });
  if (!result.ok) return result;
  const reason = isIssuer ? 'issuer_request' : 'recipient_request';
  return {
    ...result,
    goalRequest: result.goalRequest?.kind === 'cancel_contract_goal' ? result.goalRequest : null,
    event: {
      type: 'contract_cancelled',
      payload: {
        contractId: input.contract.contractId,
        outcome: 'cancelled',
        reason,
        cancelledByCharacterId: input.actingCharacterId,
        settledAmount: result.settlement.amount,
        settledResourceId: result.settlement.resourceId,
        issuerAccountId: input.contract.issuerAccountId,
        recipientCharacterId: input.contract.recipientCharacterId,
        recipientAccountId: input.contract.recipientRewardAccountId,
      },
    },
  };
}

export function prepareContractDelivery(input: {
  readonly contract: Contract | null;
  readonly contractId: string;
  readonly actingCharacterId: ActorId;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: EconomyResourceId;
  readonly requested: number;
  readonly deliveryId: string;
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFacts: M3ArchivedContractFacts;
}): ContractResult<{
  readonly duplicate: boolean;
  readonly prepared: PreparedContractDelivery | null;
  readonly economyOperation: Extract<EconomyOperation, { kind: 'contract_delivery' }> | null;
  readonly receiptFingerprint: string | null;
}> {
  const receipt = input.archiveFacts.deliveryReceipt;
  if (receipt && receipt.payload.contractId !== input.contractId) {
    return { ok: false, code: 'ARCHIVE_FACTS_MISMATCH' };
  }
  if (receipt?.payload.deliveryId === input.deliveryId) {
    const receiptFingerprint = contractDeliveryFingerprint({
      actingCharacterId: input.actingCharacterId,
      sourceAccountId: input.sourceAccountId,
      destinationAccountId: input.destinationAccountId,
      resourceId: input.resourceId,
      quantity: input.requested,
    });
    const matches = receipt.payload.sourceAccountId === input.sourceAccountId
      && receipt.payload.destinationAccountId === input.destinationAccountId
      && receipt.payload.resourceId === input.resourceId
      && receipt.payload.requested === input.requested
      && receipt.payload.receiptFingerprint === receiptFingerprint
      && receipt.participants.some((participant) => participant.kind === 'character' && participant.id === input.actingCharacterId);
    return matches
      ? { ok: true, duplicate: true, prepared: null, economyOperation: null, receiptFingerprint }
      : { ok: false, code: 'DELIVERY_ID_REUSED' };
  }
  if (input.archiveFacts.headRevision !== input.expectedRevision) return { ok: false, code: 'STALE_ARCHIVE_FACTS' };
  const archivedTerminal = input.archiveFacts.terminalSettlement;
  if (archivedTerminal && archivedTerminal.payload.contractId !== input.contractId) {
    return { ok: false, code: 'ARCHIVE_FACTS_MISMATCH' };
  }
  if (archivedTerminal) return { ok: false, code: 'CONTRACT_ALREADY_TERMINAL' };
  const contract = input.contract;
  if (!contract || contract.contractId !== input.contractId || contract.status !== 'accepted'
    || contract.objective.kind !== 'deliver_resource'
    || contract.recipientCharacterId !== input.actingCharacterId
    || contract.objective.destinationAccountId !== input.destinationAccountId
    || contract.objective.resourceId !== input.resourceId) {
    return { ok: false, code: 'CONTRACT_NOT_DELIVERABLE' };
  }
  if (!isMonthIndex(input.monthIndex)) return { ok: false, code: 'INVALID_MONTH' };
  if (input.monthIndex > contract.deadlineMonthIndex) return { ok: false, code: 'CONTRACT_EXPIRED' };
  const remainingQuantity = contract.objective.quantity - contract.deliveredQuantity;
  if (!Number.isInteger(input.requested) || input.requested < 1 || input.requested > remainingQuantity) {
    return { ok: false, code: 'DELIVERY_EXCEEDS_REMAINING' };
  }
  if (!input.deliveryId) return { ok: false, code: 'INVALID_DELIVERY_RECEIPT' };
  const receiptFingerprint = contractDeliveryFingerprint({
    actingCharacterId: input.actingCharacterId,
    sourceAccountId: input.sourceAccountId,
    destinationAccountId: contract.objective.destinationAccountId,
    resourceId: contract.objective.resourceId,
    quantity: input.requested,
  });
  return {
    ok: true,
    duplicate: false,
    prepared: {
      [preparedDeliveryBrand]: true,
      contract,
      contractId: contract.contractId,
      actingCharacterId: input.actingCharacterId,
      deliveryId: input.deliveryId,
      sourceAccountId: input.sourceAccountId,
      destinationAccountId: contract.objective.destinationAccountId,
      resourceId: contract.objective.resourceId,
      requested: input.requested,
      remainingQuantity,
      receiptFingerprint,
    },
    economyOperation: {
      kind: 'contract_delivery',
      contractId: contract.contractId,
      sourceAccountId: input.sourceAccountId,
      destinationAccountId: contract.objective.destinationAccountId,
      contractDestinationAccountId: contract.objective.destinationAccountId,
      resourceId: contract.objective.resourceId,
      requested: input.requested,
      remainingQuantity,
      commandExecutionId: null,
    },
    receiptFingerprint,
  };
}

export function applyContractDeliveryEffect(input: {
  readonly prepared: PreparedContractDelivery;
  readonly effect: EconomyTransferEffect;
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFacts: M3ArchivedContractFacts;
}): ContractResult<{
  readonly contract: Contract | null;
  readonly settlement: ContractSettlementRequest | null;
  readonly progress: { readonly requested: number; readonly transferred: number; readonly shortfall: number; readonly cumulativeDelivered: number };
  readonly receiptFingerprint: string;
  readonly emissions: readonly ContractTerminalEmission[];
}> {
  if (input.archiveFacts.headRevision !== input.expectedRevision) return { ok: false, code: 'STALE_ARCHIVE_FACTS' };
  const archivedTerminal = input.archiveFacts.terminalSettlement;
  if (archivedTerminal && archivedTerminal.payload.contractId !== input.prepared.contractId) {
    return { ok: false, code: 'ARCHIVE_FACTS_MISMATCH' };
  }
  if (archivedTerminal) return { ok: false, code: 'CONTRACT_ALREADY_TERMINAL' };
  if (!isMonthIndex(input.monthIndex)) return { ok: false, code: 'INVALID_MONTH' };
  const prepared = input.prepared;
  const effect = input.effect;
  if (effect.kind !== 'contract_delivery'
    || effect.contractId !== prepared.contractId
    || effect.sourceAccountId !== prepared.sourceAccountId
    || effect.destinationAccountId !== prepared.destinationAccountId
    || effect.resourceId !== prepared.resourceId
    || effect.requested !== prepared.requested
    || !Number.isInteger(effect.transferred)
    || effect.transferred < 0
    || effect.transferred > prepared.requested
    || effect.shortfall !== prepared.requested - effect.transferred) {
    return { ok: false, code: 'INVALID_TRANSFER' };
  }
  if (input.monthIndex > prepared.contract.deadlineMonthIndex) return { ok: false, code: 'CONTRACT_EXPIRED' };
  const preparedContract = prepared.contract;
  if (preparedContract.contractId !== prepared.contractId
    || preparedContract.status !== 'accepted'
    || preparedContract.objective.kind !== 'deliver_resource'
    || preparedContract.recipientCharacterId !== prepared.actingCharacterId
    || preparedContract.objective.destinationAccountId !== prepared.destinationAccountId
    || preparedContract.objective.resourceId !== prepared.resourceId) {
    return { ok: false, code: 'CONTRACT_NOT_DELIVERABLE' };
  }
  const quantity = preparedContract.objective.quantity;
  const cumulativeDelivered = preparedContract.deliveredQuantity + effect.transferred;
  if (cumulativeDelivered > quantity) return { ok: false, code: 'DELIVERY_EXCEEDS_REMAINING' };
  const nextContract = cumulativeDelivered === quantity
    ? null
    : { ...preparedContract, deliveredQuantity: cumulativeDelivered };
  if (nextContract !== null) {
    return {
      ok: true,
      contract: nextContract,
      settlement: null,
      progress: {
        requested: prepared.requested,
        transferred: effect.transferred,
        shortfall: effect.shortfall,
        cumulativeDelivered,
      },
      receiptFingerprint: prepared.receiptFingerprint,
      emissions: [],
    };
  }
  const settled = settleContract({
    contract: { ...prepared.contract, deliveredQuantity: cumulativeDelivered },
    outcome: 'completed',
    monthIndex: input.monthIndex,
    expectedRevision: input.expectedRevision,
    archiveFacts: input.archiveFacts,
  });
  if (!settled.ok) return settled;
  return {
    ok: true,
    contract: null,
    settlement: settled.settlement,
    progress: {
      requested: prepared.requested,
      transferred: effect.transferred,
      shortfall: effect.shortfall,
      cumulativeDelivered,
    },
    receiptFingerprint: prepared.receiptFingerprint,
    emissions: settled.emissions,
  };
}

export function expireContracts(input: {
  readonly contracts: readonly Contract[];
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFactsByContractId: Readonly<Record<string, M3ArchivedContractFacts>>;
  readonly boundActivitiesByContractId?: Readonly<Record<string, ContractActivityBinding>>;
}): ContractResult<{ readonly expired: readonly ContractTerminalResult[] }> {
  if (!isMonthIndex(input.monthIndex)) return { ok: false, code: 'INVALID_MONTH' };
  const expired: ContractTerminalResult[] = [];
  for (const contract of [...input.contracts].sort((left, right) => compareStableIds(left.contractId, right.contractId))) {
    if (contract.deadlineMonthIndex >= input.monthIndex) continue;
    const archiveFacts = input.archiveFactsByContractId[contract.contractId];
    if (!archiveFacts) return { ok: false, code: 'ARCHIVE_FACTS_REQUIRED' };
    const settlement = settleContract({
      contract,
      outcome: 'failed',
      failureReason: 'deadline',
      monthIndex: input.monthIndex,
      expectedRevision: input.expectedRevision,
      archiveFacts,
      boundActivity: input.boundActivitiesByContractId?.[contract.contractId] ?? null,
    });
    if (!settlement.ok) return settlement;
    expired.push({
      settlement: settlement.settlement,
      goalRequest: settlement.goalRequest,
      activityInterruption: settlement.activityInterruption,
      emissions: settlement.emissions,
    });
  }
  return { ok: true, expired };
}
