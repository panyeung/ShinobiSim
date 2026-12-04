import type { M3ArchivedContractFacts } from '../../persistence/m3Store';
import { hashCanonical } from '../core/hash';
import { compareStableIds, deriveStableId } from '../core/ids';
import type { M3WorldState } from '../core/types';
import { authorizePoliticsCommand } from '../politics/authority';
import type { EconomyOperation, EconomyResourceId } from '../economy';
import { findRoute } from '../travel/pathfinding';
import type { M1RouteEdge } from '../core/registry';

export type Contract = M3WorldState['contracts'][number];
type ActorId = Contract['issuerCharacterId'];
export type ContractGoalRequest = {
  readonly kind: 'create_contract_goal';
  readonly contractId: string;
  readonly actorId: ActorId;
  readonly targetProvinceId: string;
};
export type ContractResult<T> = { readonly ok: true } & T
  | { readonly ok: false; readonly code: string };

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
  const objective = input.objective;
  for (const candidate of [...input.candidates].sort((left, right) => compareStableIds(left.characterId, right.characterId))) {
    if (!candidate.living || candidate.controlled) continue;
    const rewardAccountId = [...candidate.rewardAccountIds].sort(compareStableIds)[0];
    if (!rewardAccountId) continue;
    if (objective.kind === 'reach_province') {
      if (!candidate.idle || candidate.goalCount >= 8 || candidate.hasOtherTravelContract || !candidate.canReachByDeadline
        || input.monthIndex > input.deadlineMonthIndex) continue;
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

export interface ContractSettlementRequest {
  readonly contractId: string;
  readonly outcome: 'completed' | 'failed' | 'cancelled';
  readonly amount: number;
  readonly resourceId: EconomyResourceId;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly economyOperation: Extract<EconomyOperation, { kind: 'escrow_payment' | 'escrow_refund' }>;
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
}): ContractResult<{
  readonly contract: Contract;
  readonly economyOperation: Extract<EconomyOperation, { kind: 'escrow_deposit' }>;
  readonly event: { readonly type: 'contract_created'; readonly payload: Record<string, unknown> };
}> {
  const objective = input.objective;
  if (input.state.contracts.length >= 48) return { ok: false, code: 'CONTRACT_CAPACITY' };
  if (!Number.isInteger(input.rewardQuantity) || input.rewardQuantity < 1 || input.rewardQuantity > 1_000_000_000
    || !Number.isInteger(input.monthIndex) || input.monthIndex < 0
    || !Number.isInteger(input.deadlineMonthIndex) || input.deadlineMonthIndex < input.monthIndex) {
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
    mode: 'public',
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
}): ContractResult<{ readonly contract: Contract; readonly goalRequest: ContractGoalRequest | null }> {
  if (input.contract.status !== 'open') return { ok: false, code: 'CONTRACT_NOT_OPEN' };
  const recipientRewardAccountId = [...input.authorizedRewardAccountIds].sort(compareStableIds)[0];
  if (!recipientRewardAccountId) return { ok: false, code: 'NO_REWARD_ACCOUNT' };
  const contract: Contract = {
    ...input.contract,
    status: 'accepted',
    recipientCharacterId: input.recipientCharacterId,
    recipientRewardAccountId,
  };
  return {
    ok: true,
    contract,
    goalRequest: contract.objective.kind === 'reach_province' ? {
      kind: 'create_contract_goal',
      contractId: contract.contractId,
      actorId: input.recipientCharacterId,
      targetProvinceId: contract.objective.targetProvinceId,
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
  return input.contract.status === 'accepted'
    && input.contract.contractId === input.contractId
    && input.contract.recipientCharacterId === input.actorId
    && input.contract.objective.kind === 'reach_province'
    && input.contract.objective.targetProvinceId === input.targetProvinceId
    && input.monthIndex <= input.contract.deadlineMonthIndex;
}

export function settleContract(input: {
  readonly contract: Contract;
  readonly outcome: ContractSettlementRequest['outcome'];
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFacts: M3ArchivedContractFacts;
}): ContractResult<{
  readonly contract: null;
  readonly settlement: ContractSettlementRequest;
  readonly goalRequest: { readonly kind: 'complete_contract_goal' | 'cancel_contract_goal'; readonly contractId: string; readonly actorId: ActorId } | null;
}> {
  if (input.archiveFacts.headRevision !== input.expectedRevision) return { ok: false, code: 'STALE_ARCHIVE_FACTS' };
  if (input.archiveFacts.terminalSettlement?.payload.contractId === input.contract.contractId) {
    return { ok: false, code: 'CONTRACT_ALREADY_TERMINAL' };
  }
  if (input.monthIndex < 0 || !Number.isInteger(input.monthIndex)) return { ok: false, code: 'INVALID_MONTH' };
  if (input.outcome === 'completed' && input.contract.status !== 'accepted') {
    return { ok: false, code: 'CONTRACT_NOT_ACCEPTED' };
  }
  const successful = input.outcome === 'completed';
  const destinationAccountId = successful
    ? input.contract.recipientRewardAccountId
    : input.contract.issuerAccountId;
  if (!destinationAccountId) return { ok: false, code: 'CONTRACT_NOT_ACCEPTED' };
  const settlement: ContractSettlementRequest = {
    contractId: input.contract.contractId,
    outcome: input.outcome,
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
  return {
    ok: true,
    contract: null,
    settlement,
    goalRequest: input.contract.objective.kind === 'reach_province' && input.contract.recipientCharacterId !== null
      ? {
          kind: successful ? 'complete_contract_goal' : 'cancel_contract_goal',
          contractId: input.contract.contractId,
          actorId: input.contract.recipientCharacterId,
        }
      : null,
  };
}

export function cancelContract(input: {
  readonly contract: Contract;
  readonly actingCharacterId: ActorId;
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFacts: M3ArchivedContractFacts;
}): ContractResult<{
  readonly contract: null;
  readonly settlement: ContractSettlementRequest;
  readonly goalRequest: { readonly kind: 'cancel_contract_goal'; readonly contractId: string; readonly actorId: ActorId } | null;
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
  });
  if (!result.ok) return result;
  const reason = isIssuer ? 'issuer_request' : 'recipient_request';
  return {
    ...result,
    goalRequest: input.contract.objective.kind === 'reach_province' && input.contract.recipientCharacterId !== null
      ? { kind: 'cancel_contract_goal', contractId: input.contract.contractId, actorId: input.contract.recipientCharacterId }
      : null,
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

export function applyContractDelivery(input: {
  readonly contract: Contract | null;
  readonly contractId: string;
  readonly actingCharacterId: ActorId;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: EconomyResourceId;
  readonly requested: number;
  readonly transferred: number;
  readonly deliveryId: string;
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFacts: M3ArchivedContractFacts;
}): ContractResult<{
  readonly duplicate: boolean;
  readonly contract: Contract | null;
  readonly settlement: ContractSettlementRequest | null;
  readonly economyOperation: Extract<EconomyOperation, { kind: 'contract_delivery' }> | null;
  readonly progress: { readonly requested: number; readonly transferred: number; readonly shortfall: number; readonly cumulativeDelivered: number } | null;
  readonly receiptFingerprint: string | null;
}> {
  if (input.archiveFacts.headRevision !== input.expectedRevision) return { ok: false, code: 'STALE_ARCHIVE_FACTS' };
  const receipt = input.archiveFacts.deliveryReceipt;
  if (receipt?.payload.contractId === input.contractId && receipt.payload.deliveryId === input.deliveryId) {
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
      ? { ok: true, duplicate: true, contract: input.contract, settlement: null, economyOperation: null, progress: null, receiptFingerprint }
      : { ok: false, code: 'DELIVERY_ID_REUSED' };
  }
  const contract = input.contract;
  if (!contract || contract.contractId !== input.contractId || contract.status !== 'accepted' || contract.objective.kind !== 'deliver_resource'
    || contract.objective.destinationAccountId !== input.destinationAccountId || contract.objective.resourceId !== input.resourceId) {
    return { ok: false, code: 'CONTRACT_NOT_DELIVERABLE' };
  }
  const remainingQuantity = contract.objective.quantity - contract.deliveredQuantity;
  if (!Number.isInteger(input.requested) || input.requested < 1 || input.requested > remainingQuantity) {
    return { ok: false, code: 'DELIVERY_EXCEEDS_REMAINING' };
  }
  if (!Number.isInteger(input.transferred) || input.transferred < 0 || input.transferred > input.requested) {
    return { ok: false, code: 'INVALID_TRANSFER' };
  }
  if (!input.deliveryId) return { ok: false, code: 'INVALID_DELIVERY_RECEIPT' };
  const cumulativeDelivered = contract.deliveredQuantity + input.transferred;
  const nextContract = cumulativeDelivered === contract.objective.quantity
    ? null
    : { ...contract, deliveredQuantity: cumulativeDelivered };
  const settlement = nextContract === null
    ? settleContract({ contract: { ...contract, deliveredQuantity: cumulativeDelivered }, outcome: 'completed', monthIndex: input.monthIndex, expectedRevision: input.expectedRevision, archiveFacts: input.archiveFacts })
    : null;
  if (settlement && !settlement.ok) return settlement;
  const terminal = settlement?.ok ? settlement.settlement : null;
  return {
    ok: true,
    duplicate: false,
    contract: nextContract,
    settlement: terminal,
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
    progress: {
      requested: input.requested,
      transferred: input.transferred,
      shortfall: input.requested - input.transferred,
      cumulativeDelivered,
    },
    receiptFingerprint: contractDeliveryFingerprint({
      actingCharacterId: input.actingCharacterId,
      sourceAccountId: input.sourceAccountId,
      destinationAccountId: contract.objective.destinationAccountId,
      resourceId: contract.objective.resourceId,
      quantity: input.requested,
    }),
  };
}

export function expireContracts(input: {
  readonly contracts: readonly Contract[];
  readonly monthIndex: number;
  readonly expectedRevision: number;
  readonly archiveFactsByContractId: Readonly<Record<string, M3ArchivedContractFacts>>;
}): ContractResult<{ readonly expired: readonly ContractSettlementRequest[] }> {
  const expired: ContractSettlementRequest[] = [];
  for (const contract of [...input.contracts].sort((left, right) => compareStableIds(left.contractId, right.contractId))) {
    if (contract.deadlineMonthIndex >= input.monthIndex) continue;
    const archiveFacts = input.archiveFactsByContractId[contract.contractId];
    if (!archiveFacts) return { ok: false, code: 'ARCHIVE_FACTS_REQUIRED' };
    const settlement = settleContract({
      contract,
      outcome: 'failed',
      monthIndex: input.monthIndex,
      expectedRevision: input.expectedRevision,
      archiveFacts,
    });
    if (!settlement.ok) return settlement;
    expired.push(settlement.settlement);
  }
  return { ok: true, expired };
}
