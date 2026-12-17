import { politicsParticipants } from '../politics/events';
import { findRoute } from '../travel/pathfinding';
import { createContract } from '../contracts';
import { applyEconomyOperations, type EconomyResourceId } from '../economy';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import type { M5BudgetEmission } from './m5Budget';
import {
  M5_EVENT_FORMAT_VERSION,
  m5EmittedEventSchema,
  type M5ArchiveEvent,
  type M5WorldState,
} from './m5Types';
import type { M1RouteEdge } from './registry';
import type { M3EntityRef, M3WorldState } from './types';

export const M5_GENESIS_OFFER_DEADLINE_MONTH_INDEX = 12;
export const M5_GENESIS_OFFER_REWARD_QUANTITY = 1;
export const M5_GENESIS_OFFER_RESOURCE_ID: EconomyResourceId = 'shinobi-m3:resource-currency';

export interface M5GenesisOfferInput {
  readonly worldId: string;
  readonly politics: M5WorldState['politics'];
  readonly characters: readonly M5WorldState['characters'][number][];
  readonly economy: M5WorldState['economy'];
  readonly routeEdges: readonly M1RouteEdge[];
  readonly sequence: number;
}

export interface M5GenesisOffer {
  readonly contract: M5WorldState['contracts'][number];
  readonly economy: M5WorldState['economy'];
  readonly event: M5ArchiveEvent;
  readonly commandExecutionId: string;
  readonly emission: M5BudgetEmission;
}

/**
 * Shared participant builder for `contract_created`, used by both the public
 * create_contract command and the fresh-world genesis offer.
 */
export function contractCreatedEventParticipants(
  contract: Pick<
    M5WorldState['contracts'][number],
    'contractId' | 'issuerCharacterId' | 'issuerOfficeId' | 'issuerAccountId' | 'escrowAccountId' | 'objective'
  >,
  issuerAccount: M5WorldState['economy']['accounts'][number],
  accounts: readonly M5WorldState['economy']['accounts'][number][],
): M3EntityRef[] {
  const objective = contract.objective;
  const destination = objective.kind === 'deliver_resource'
    ? accounts.find((account) => account.accountId === objective.destinationAccountId)
    : undefined;
  return politicsParticipants(
    { kind: 'character', id: contract.issuerCharacterId },
    { kind: 'office', id: contract.issuerOfficeId },
    ...(issuerAccount.kind === 'settlement'
      ? [{ kind: 'settlement' as const, id: issuerAccount.settlementId }]
      : []),
    { kind: 'account', id: contract.issuerAccountId },
    { kind: 'account', id: contract.escrowAccountId },
    { kind: 'contract', id: contract.contractId },
    ...(objective.kind === 'deliver_resource' && destination?.kind === 'settlement'
      ? [
        { kind: 'account' as const, id: destination.accountId },
        { kind: 'settlement' as const, id: destination.settlementId },
      ]
      : objective.kind === 'reach_province'
        ? [{ kind: 'province' as const, id: objective.targetProvinceId }]
        : []),
  );
}

/**
 * Deterministic fresh-world genesis offer: the lowest-officeId non-controlled
 * living office holder whose settlement province differs from the controlled
 * character's location and is reachable within the deadline issues one
 * reach_province contract using the existing createContract rules.
 */
export function createM5GenesisOffer(input: M5GenesisOfferInput): M5GenesisOffer {
  const controlledCharacterId = input.politics.controlledCharacterId;
  if (controlledCharacterId === null) {
    throw new Error('M5 genesis offer requires a controlled character');
  }
  const controlled = input.characters.find((character) => character.characterId === controlledCharacterId);
  if (!controlled) throw new Error('M5 genesis offer controlled character is missing from the roster');

  const sortedOffices = [...input.politics.offices]
    .sort((left, right) => compareStableIds(String(left.officeId), String(right.officeId)));
  let selected: {
    readonly settlement: M5WorldState['economy']['settlements'][number];
    readonly issuerAccount: M5WorldState['economy']['accounts'][number];
    readonly issuerCharacterId: string;
  } | null = null;
  for (const office of sortedOffices) {
    if (office.holderId === controlledCharacterId) continue;
    const settlement = input.economy.settlements.find((entry) => entry.settlementId === office.settlementId);
    if (!settlement) continue;
    if (settlement.provinceId === controlled.locationId) continue;
    const route = findRoute(input.routeEdges, controlled.locationId, settlement.provinceId);
    if (route.status !== 'found' || route.durationMonths > M5_GENESIS_OFFER_DEADLINE_MONTH_INDEX) continue;
    const holder = input.characters.find((character) => character.characterId === office.holderId);
    if (!holder || holder.status !== 'living') continue;
    const issuerAccount = input.economy.accounts.find((account) =>
      account.kind === 'settlement'
      && account.settlementId === office.settlementId
      && account.resourceId === M5_GENESIS_OFFER_RESOURCE_ID);
    if (!issuerAccount) {
      throw new Error(`M5 genesis offer issuer settlement ${String(office.settlementId)} lacks a currency account`);
    }
    selected = { settlement, issuerAccount, issuerCharacterId: holder.characterId };
    break;
  }
  if (selected === null) {
    throw new Error('M5 fresh world has no eligible NPC office holder for the genesis contract offer');
  }

  const commandExecutionId = deriveStableId('command', `${input.worldId}|genesis-offer|1`);
  const contractState = {
    worldId: input.worldId,
    contracts: [],
    characters: input.characters,
    politics: input.politics,
    economy: input.economy,
  } as unknown as M3WorldState;
  const created = createContract({
    state: contractState,
    commandId: commandExecutionId,
    commandExecutionId,
    actingCharacterId: selected.issuerCharacterId as M3WorldState['contracts'][number]['issuerCharacterId'],
    issuerAccountId: selected.issuerAccount.accountId,
    objective: { kind: 'reach_province', targetProvinceId: selected.settlement.provinceId },
    deadlineMonthIndex: M5_GENESIS_OFFER_DEADLINE_MONTH_INDEX,
    monthIndex: 0,
    rewardResourceId: M5_GENESIS_OFFER_RESOURCE_ID,
    rewardQuantity: M5_GENESIS_OFFER_REWARD_QUANTITY,
    authorizationMode: 'monthly',
  });
  if (!created.ok) {
    throw new Error(`M5 genesis contract offer rejected: ${created.code}`);
  }

  const escrow = applyEconomyOperations({
    state: input.economy as unknown as M3WorldState['economy'],
    monthIndex: 0,
    historyComplete: true,
    operations: [created.economyOperation],
  });
  if (!escrow.ok) {
    throw new Error(`M5 genesis contract escrow rejected: ${escrow.code}`);
  }

  const event = m5EmittedEventSchema.parse({
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', input.sequence),
    monthIndex: 0,
    sequence: input.sequence,
    participants: contractCreatedEventParticipants(created.contract, selected.issuerAccount, input.economy.accounts),
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'public_command',
    commandExecutionId,
    type: created.event.type,
    payload: created.event.payload,
  }) as M5ArchiveEvent;

  return {
    contract: created.contract as M5WorldState['contracts'][number],
    economy: escrow.state as unknown as M5WorldState['economy'],
    event,
    commandExecutionId,
    emission: {
      budgetClass: 'public_command',
      source: 'ordinary_command',
      commandExecutionId,
      contractId: null,
      settlementId: null,
    },
  };
}
