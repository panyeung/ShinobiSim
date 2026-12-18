import type { z } from 'zod';

import { canonicalJson, hashCanonical } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { InvariantError } from './invariants';
import type { HealthState } from './m4State';
import { M5_OFFICE_PROVINCE_BY_ID } from './m5State';
import {
  M5_BLOODLINE_IDS,
  M5_CLAN_IDS,
  M5_M3_CLAN_IDS,
  M5_PROFESSION_IDS,
  M5_PROVINCE_IDS,
} from './m5Types';
import {
  M6_FROZEN_SETTLEMENT_PROVINCE_BY_ID,
  M6_INITIAL_TOTAL_POPULATION,
  M6_LEDGER_MONTHLY_CAP,
  M6_LEDGER_MONTH_ZERO_CAP,
  M6_MAX_EVENTS,
  M6_MAX_LIVING_CHARACTERS,
  M6_MAX_SETTLEMENTS_PER_PROVINCE,
  M6_MIN_SETTLEMENTS,
  M6_MONTH_ZERO_ENVELOPE,
  M6_MAX_SETTLEMENTS,
  M6_RESOURCE_IDS,
  M6_TOTAL_CURRENCY,
  m6WorldStateObjectSchema,
  type M6WorldState,
} from './m6Types';
import {
  refineM3GoalActivityReferences,
  refineM3InheritedHistory,
  refineM3ParentageReferences,
  refineM3PoliticsReferences,
  refineWorldStateReferences,
  type RefinementEvent,
} from './types';
import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE,
  CIVICS_BLUEPRINT_SLOT_IDS,
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_PREREQUISITES,
  CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID,
  civicsVillageOfficeId,
  civicsVillageSettlementId,
  type CivicsBlueprintId,
  type CivicsKnowledgeId,
} from '../civics/types';

export type { M6WorldState, M6WorldStateObject } from './m6Types';

const RESOURCE_IDS = M6_RESOURCE_IDS as readonly string[];
const CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';
const BLUEPRINT_ARCHIVE: CivicsBlueprintId = 'shinobi-m6:blueprint-archive';
const BLUEPRINT_ACADEMY: CivicsBlueprintId = 'shinobi-m6:blueprint-academy';
const PROVINCE_IDS = new Set<string>(M5_PROVINCE_IDS);

function isM6CountedEventFormat(event: RefinementEvent): boolean {
  return event.eventFormatVersion === 3 || event.eventFormatVersion === 4
    || event.eventFormatVersion === 5 || event.eventFormatVersion === 6;
}

function serialOf(id: string, prefix: string): number | null {
  const head = `${prefix}_`;
  if (!id.startsWith(head)) return null;
  const tail = id.slice(head.length);
  if (tail.length < 6 || !/^[0-9a-z]+$/.test(tail)) return null;
  const serial = Number.parseInt(tail, 36);
  if (!Number.isSafeInteger(serial) || serial < 1) return null;
  return formatSequenceId(prefix, serial) === id ? serial : null;
}

// ---------------------------------------------------------------------------
// Frozen M5-level content, clan and history refinements (schema 8 parity)
// ---------------------------------------------------------------------------

function refineM6ContentReferences(state: M6WorldState, context: z.RefinementCtx): void {
  const bloodlines = new Set<string>(M5_BLOODLINE_IDS);
  const professions = new Set<string>(M5_PROFESSION_IDS);
  state.characters.forEach((character, index) => {
    if (character.bloodlineId !== null && !bloodlines.has(character.bloodlineId)) {
      context.addIssue({
        code: 'custom',
        path: ['characters', index, 'bloodlineId'],
        message: `Unknown M5 bloodline reference: ${character.bloodlineId}`,
      });
    }
    if (character.professionId !== null && !professions.has(character.professionId)) {
      context.addIssue({
        code: 'custom',
        path: ['characters', index, 'professionId'],
        message: `Unknown M5 profession reference: ${character.professionId}`,
      });
    }
  });
}

function refineM6Clans(state: M6WorldState, context: z.RefinementCtx): void {
  const actualIds = state.politics.clans.map((clan) => clan.clanId).sort(compareStableIds);
  const matches = (expectedIds: readonly string[]): boolean => {
    const expected = [...expectedIds].sort(compareStableIds);
    return actualIds.length === expected.length && actualIds.every((id, index) => id === expected[index]);
  };
  const valid = state.origin === 'new'
    ? matches(M5_CLAN_IDS)
    : matches(M5_M3_CLAN_IDS) || matches(M5_CLAN_IDS);
  if (!valid) {
    context.addIssue({
      code: 'custom',
      path: ['politics', 'clans'],
      message: state.origin === 'new'
        ? 'A fresh M6 world must keep exactly the 4 frozen M5 clan IDs'
        : 'A migrated M6 world must keep exactly the 2 frozen M3 clan IDs or the 4 frozen M5 clan IDs',
    });
  }
}

function refineM6ClanLeaders(state: M6WorldState, context: z.RefinementCtx): void {
  const characterById = new Map(state.characters.map((character) => [character.characterId, character]));
  state.politics.clans.forEach((clan, index) => {
    if (clan.leaderCharacterId === null) return;
    const leader = characterById.get(clan.leaderCharacterId);
    if (!leader || leader.status !== 'living') {
      context.addIssue({ code: 'custom', path: ['politics', 'clans', index, 'leaderCharacterId'], message: 'A clan leader must be a living character' });
      return;
    }
    const member = state.politics.clanMemberships.some((membership) =>
      membership.clanId === clan.clanId && membership.characterId === clan.leaderCharacterId && membership.status === 'active');
    if (!member) {
      context.addIssue({ code: 'custom', path: ['politics', 'clans', index, 'leaderCharacterId'], message: 'A clan leader must hold an active membership in that clan' });
    }
  });
}

function refineM6BaseHistory(state: M6WorldState, context: z.RefinementCtx): void {
  const relationshipPairs = new Set<string>();
  state.relationships.forEach((edge, index) => {
    const pair = `${edge.fromId}->${edge.toId}`;
    if (relationshipPairs.has(pair)) {
      context.addIssue({ code: 'custom', path: ['relationships', index], message: `duplicate relationship ${pair}` });
    }
    relationshipPairs.add(pair);
  });
  const mentorPairs = new Set<string>();
  state.mentorLinks.forEach((link, index) => {
    const pair = `${link.teacherId}->${link.learnerId}`;
    if (mentorPairs.has(pair)) {
      context.addIssue({ code: 'custom', path: ['mentorLinks', index], message: `duplicate mentor link ${pair}` });
    }
    mentorPairs.add(pair);
  });
  if (state.tickCount !== state.clock.monthIndex) {
    context.addIssue({ code: 'custom', path: ['tickCount'], message: 'Tick count must match the M6 month index' });
  }
  for (const [index, character] of state.characters.entries()) {
    if (character.ageMonths !== state.clock.monthIndex - character.birthMonthIndex
      || character.birthMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['characters', index, 'ageMonths'], message: 'Character age must match its birth month and the M6 month index' });
    }
  }
  const livingCount = state.characters.filter((character) => character.status === 'living').length;
  if (livingCount > M6_MAX_LIVING_CHARACTERS) {
    context.addIssue({ code: 'custom', path: ['characters'], message: `M6 allows at most ${M6_MAX_LIVING_CHARACTERS} living characters` });
  }
  if (state.archiveFloorSequence > state.contractFactsStartSequence) {
    context.addIssue({ code: 'custom', path: ['archiveFloorSequence'], message: 'Archive floor must not pass the contract fact start sequence' });
  }
  if (state.contractFactsStartSequence > state.eventSequence) {
    context.addIssue({ code: 'custom', path: ['contractFactsStartSequence'], message: 'Contract fact start sequence must not exceed the event head' });
  }
  if (state.origin === 'new' && state.contractFactsStartSequence !== 1) {
    context.addIssue({ code: 'custom', path: ['contractFactsStartSequence'], message: 'New-world contract facts start at the first initialization event' });
  }
  const firstRetainedSequence = state.eventSequence - state.events.length + 1;
  let previousEventMonth = -1;
  for (const [index, event] of state.events.entries()) {
    const refinement = event as unknown as RefinementEvent;
    if (event.sequence >= state.contractFactsStartSequence && !isM6CountedEventFormat(refinement)) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'M2 events cannot follow the M3 fact boundary' });
    }
    if (event.sequence !== firstRetainedSequence + index) {
      context.addIssue({ code: 'custom', path: ['events', index, 'sequence'], message: 'Retained events must be contiguous and ordered' });
    }
    if (event.id !== formatSequenceId('evt', event.sequence)) {
      context.addIssue({ code: 'custom', path: ['events', index, 'id'], message: 'Event ID must match its sequence' });
    }
    if (event.monthIndex < previousEventMonth || event.monthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['events', index, 'monthIndex'], message: 'Event months must be ordered and no later than the current month' });
    }
    previousEventMonth = event.monthIndex;
  }
  if (state.legacyEventsUnavailable !== state.archiveFloorSequence - 1) {
    context.addIssue({ code: 'custom', path: ['legacyEventsUnavailable'], message: 'Unavailable legacy history must match the archive floor' });
  }
  const availableEvents = Math.max(0, state.eventSequence - state.archiveFloorSequence + 1);
  const expectedRetainedEvents = Math.min(availableEvents, M6_MAX_EVENTS);
  if (state.events.length !== expectedRetainedEvents
    || state.events.length + state.diagnostics.eventsDropped !== state.eventSequence) {
    context.addIssue({ code: 'custom', path: ['events'], message: 'Retained event window and dropped count must match the event head' });
  }
  if (state.eventSequence > 0 && state.eventSequence - state.events.length + 1 < state.archiveFloorSequence) {
    context.addIssue({ code: 'custom', path: ['archiveFloorSequence'], message: 'Archive floor cannot follow retained M6 state history' });
  }
  if (state.currentMonthEventCount > state.eventSequence || state.currentMonthBirthCount > state.currentMonthEventCount) {
    context.addIssue({ code: 'custom', path: ['currentMonthEventCount'], message: 'Current-month counters exceed their event history' });
  }
  const retainedCurrentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (state.currentMonthEventCount !== retainedCurrentMonthEvents.length) {
    context.addIssue({ code: 'custom', path: ['currentMonthEventCount'], message: 'Current-month event count must match its complete retained month' });
  }
  const retainedBirthCount = retainedCurrentMonthEvents.filter((event) => event.type === 'character_born').length;
  if (state.currentMonthBirthCount !== retainedBirthCount) {
    context.addIssue({ code: 'custom', path: ['currentMonthBirthCount'], message: 'Current-month birth count must match its complete retained month' });
  }
  const visibleCommandIds = new Set(retainedCurrentMonthEvents.flatMap((event) => {
    const refinement = event as unknown as RefinementEvent & { readonly eventFormatVersion?: number };
    return isM6CountedEventFormat(refinement) && refinement.commandExecutionId != null
      ? [refinement.commandExecutionId]
      : [];
  }));
  const expectedCommandIds = [...visibleCommandIds].sort(compareStableIds);
  if (expectedCommandIds.length !== state.currentMonthCommandExecutionIds.length
    || expectedCommandIds.some((id, index) => id !== state.currentMonthCommandExecutionIds[index])) {
    context.addIssue({ code: 'custom', path: ['currentMonthCommandExecutionIds'], message: 'Current-month command IDs must match the complete retained month' });
  }
  for (const [index, contract] of state.contracts.entries()) {
    if (contract.objective.kind === 'deliver_resource' && contract.deliveredQuantity > contract.objective.quantity) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'deliveredQuantity'], message: 'Delivery progress cannot exceed its objective quantity' });
    }
    if (contract.objective.kind === 'reach_province' && contract.deliveredQuantity !== 0) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'deliveredQuantity'], message: 'Travel contracts cannot have delivery progress' });
    }
  }
  const settlementIds = new Set(state.economy.settlements.map((settlement) => settlement.settlementId));
  const characterIds = new Set(state.characters.map((character) => character.characterId));
  const officesById = new Map(state.politics.offices.map((office) => [office.officeId, office]));
  const accountsById = new Map<string, (typeof state.economy.accounts)[number]>();
  const settlementResourceKeys = new Set<string>();
  for (const [index, account] of state.economy.accounts.entries()) {
    if (accountsById.has(account.accountId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts', index, 'accountId'], message: 'Account IDs must be unique' });
    }
    accountsById.set(account.accountId, account);
    if (account.kind === 'settlement') {
      const key = JSON.stringify([account.settlementId, account.resourceId]);
      if (!settlementIds.has(account.settlementId)
        || account.accountId !== deriveStableId('account', `${account.settlementId}|${account.resourceId}`)
        || settlementResourceKeys.has(key)) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts', index], message: 'Settlement account identity and ownership must be unique and derived' });
      }
      settlementResourceKeys.add(key);
    } else if (account.accountId !== deriveStableId('account', `escrow|${account.contractId}|${account.resourceId}`)) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts', index, 'accountId'], message: 'Escrow account ID must derive from its contract and resource' });
    }
  }
  for (const settlement of state.economy.settlements) {
    for (const resourceId of RESOURCE_IDS) {
      if (!settlementResourceKeys.has(JSON.stringify([settlement.settlementId, resourceId]))) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: `Missing ${resourceId} account for ${settlement.settlementId}` });
      }
    }
  }
  const contractsById = new Map<string, (typeof state.contracts)[number]>();
  for (const [index, contract] of state.contracts.entries()) {
    if (contractsById.has(contract.contractId)) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'contractId'], message: 'Active contract IDs must be unique' });
    }
    contractsById.set(contract.contractId, contract);
    const issuerOffice = officesById.get(contract.issuerOfficeId);
    const issuerAccount = accountsById.get(contract.issuerAccountId);
    const rewardAccount = contract.recipientRewardAccountId === null
      ? null
      : accountsById.get(contract.recipientRewardAccountId);
    const escrowAccount = accountsById.get(contract.escrowAccountId);
    const expectedEscrowId = deriveStableId('account', `escrow|${contract.contractId}|${contract.rewardResourceId}`);
    if (issuerAccount?.kind !== 'settlement' || issuerAccount.resourceId !== contract.rewardResourceId
      || !characterIds.has(contract.issuerCharacterId)
      || issuerOffice?.settlementId !== issuerAccount.settlementId
      || contract.escrowAccountId !== expectedEscrowId
      || escrowAccount?.kind !== 'escrow' || escrowAccount.contractId !== contract.contractId
      || escrowAccount.resourceId !== contract.rewardResourceId || escrowAccount.balance !== contract.rewardQuantity) {
      context.addIssue({ code: 'custom', path: ['contracts', index], message: 'Active contract funding must match its settlement issuer and derived escrow account' });
    }
    if (contract.recipientRewardAccountId !== null
      && (rewardAccount?.kind !== 'settlement' || rewardAccount.resourceId !== contract.rewardResourceId)) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'recipientRewardAccountId'], message: 'Recipient reward account must be a settlement account for the reward resource' });
    }
    const recipient = contract.recipientCharacterId === null
      ? null
      : state.characters.find((character) => character.characterId === contract.recipientCharacterId);
    if (contract.recipientCharacterId !== null && (!recipient || recipient.status !== 'living')) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'recipientCharacterId'], message: 'Contract recipient must resolve to a living character' });
    }
    if (contract.objective.kind === 'deliver_resource') {
      const destinationAccount = accountsById.get(contract.objective.destinationAccountId);
      if (contract.objective.destinationAccountId === contract.issuerAccountId
        || destinationAccount?.kind !== 'settlement' || destinationAccount.resourceId !== contract.objective.resourceId) {
        context.addIssue({ code: 'custom', path: ['contracts', index, 'objective', 'destinationAccountId'], message: 'Delivery destination must be a settlement account for the objective resource' });
      }
    }
  }
  for (const [index, account] of state.economy.accounts.entries()) {
    if (account.kind === 'escrow') {
      const contract = contractsById.get(account.contractId);
      if (!contract || contract.escrowAccountId !== account.accountId
        || contract.rewardResourceId !== account.resourceId || contract.rewardQuantity !== account.balance) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts', index], message: 'Every active escrow must match exactly one active contract' });
      }
    }
  }
  const checkpoint = state.economy.ledgerCheckpoint;
  const expectedCheckpointMonth = state.clock.monthIndex >= 2 ? state.clock.monthIndex - 2 : null;
  if (checkpoint.throughMonthIndex !== expectedCheckpointMonth) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughMonthIndex'], message: 'Ledger checkpoint must align to the complete-month retention boundary' });
  }
  if (checkpoint.throughMonthIndex === null && checkpoint.throughSequence !== 0) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughSequence'], message: 'An un-compacted ledger checkpoint must have sequence zero' });
  }
  if (checkpoint.throughMonthIndex !== null && checkpoint.throughMonthIndex >= state.clock.monthIndex) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughMonthIndex'], message: 'Ledger checkpoint must precede the current month' });
  }
  if (checkpoint.throughSequence + state.economy.ledger.length !== state.economy.ledgerSequence) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerSequence'], message: 'Ledger sequence must reconcile checkpoint and retained detail' });
  }
  const ledgerAccounts = new Map(state.economy.accounts.map((account) => [account.accountId, account]));
  const ledgerResourceByAccountId = new Map<string, string>();
  const monthEntryCounts = new Map<number, number>();
  const netByAccountId = new Map<string, number>();
  const transferPairDeltas = new Map<string, Map<string, number>>();
  const transferPairAccounts = new Map<string, readonly [string, string]>();
  let previousMonth = checkpoint.throughMonthIndex ?? -1;
  state.economy.ledger.forEach((entry, index) => {
    const expectedSequence = checkpoint.throughSequence + index + 1;
    if (entry.entryId !== formatSequenceId('ledger', expectedSequence)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'entryId'], message: 'Ledger entry ID must match its global sequence' });
    }
    if (entry.monthIndex < previousMonth || entry.monthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Ledger months must be ordered and no later than the current month' });
    }
    if (checkpoint.throughMonthIndex !== null && entry.monthIndex <= checkpoint.throughMonthIndex) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Retained ledger detail must follow the checkpoint month' });
    }
    if (entry.monthIndex < Math.max(0, state.clock.monthIndex - 1)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Ledger detail may contain only the current and prior month' });
    }
    previousMonth = entry.monthIndex;
    monthEntryCounts.set(entry.monthIndex, (monthEntryCounts.get(entry.monthIndex) ?? 0) + 1);
    const account = ledgerAccounts.get(entry.accountId);
    const priorResourceId = ledgerResourceByAccountId.get(entry.accountId);
    if ((account && account.resourceId !== entry.resourceId) || (priorResourceId !== undefined && priorResourceId !== entry.resourceId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'Ledger entry must reference an account with the same resource' });
    }
    if (!account && (!entry.contractId || !entry.reason.startsWith('escrow_'))) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'Only a terminal escrow may be absent from active accounts' });
    }
    if (!account && entry.contractId !== null
      && (entry.accountId !== deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`)
        || state.contracts.some((contract) => contract.contractId === entry.contractId))) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'A removed escrow ID must match a terminal contract' });
    }
    ledgerResourceByAccountId.set(entry.accountId, entry.resourceId);
    netByAccountId.set(entry.accountId, (netByAccountId.get(entry.accountId) ?? 0) + entry.delta);
    const pairedReason = entry.reason === 'public_transfer' || entry.reason === 'escrow_deposit'
      || entry.reason === 'escrow_payment' || entry.reason === 'escrow_refund' || entry.reason === 'contract_delivery';
    if (pairedReason !== (entry.counterpartyAccountId !== null)
      || (entry.counterpartyAccountId !== null && entry.counterpartyAccountId === entry.accountId)
      || (entry.reason === 'public_transfer' && entry.contractId !== null)
      || (entry.reason !== 'public_transfer' && entry.reason !== 'production' && entry.reason !== 'consumption' && entry.contractId === null)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Ledger counterparty and contract fields must match the operation' });
    }
    if (entry.counterpartyAccountId !== null) {
      const [firstAccountId, secondAccountId] = [entry.accountId, entry.counterpartyAccountId].sort(compareStableIds);
      const pairKey = JSON.stringify([entry.monthIndex, entry.resourceId, entry.reason, entry.contractId, entry.commandExecutionId,
        firstAccountId, secondAccountId, Math.abs(entry.delta)]);
      const accountDeltas = transferPairDeltas.get(pairKey) ?? new Map<string, number>();
      accountDeltas.set(entry.accountId, (accountDeltas.get(entry.accountId) ?? 0) + entry.delta);
      transferPairDeltas.set(pairKey, accountDeltas);
      transferPairAccounts.set(pairKey, [firstAccountId, secondAccountId]);
    }
    if (entry.reason === 'public_transfer' || entry.reason === 'contract_delivery') {
      const other = entry.counterpartyAccountId ? ledgerAccounts.get(entry.counterpartyAccountId) : undefined;
      if (account?.kind !== 'settlement' || other?.kind !== 'settlement') {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Public and delivery transfers require settlement accounts' });
      }
    }
    if (entry.reason.startsWith('escrow_')) {
      const escrowId = entry.contractId === null
        ? null
        : deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`);
      const isEscrowEntry = escrowId !== null && entry.accountId === escrowId;
      const pointsToEscrow = escrowId !== null && entry.counterpartyAccountId === escrowId;
      const activeContract = state.contracts.find((contract) => contract.contractId === entry.contractId);
      const escrowAccount = escrowId === null ? undefined : ledgerAccounts.get(escrowId);
      const depositSource = isEscrowEntry ? ledgerAccounts.get(entry.counterpartyAccountId ?? '') : account;
      if (!escrowId || (!isEscrowEntry && !pointsToEscrow)) {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow operations must reference the contract-derived escrow account' });
      } else if (entry.reason === 'escrow_deposit') {
        if (depositSource?.kind !== 'settlement' || (activeContract && (activeContract.escrowAccountId !== escrowId || escrowAccount?.kind !== 'escrow'
          || escrowAccount.contractId !== entry.contractId))
          || (isEscrowEntry ? entry.delta <= 0 : entry.delta >= 0)) {
          context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow deposits must fund the active contract escrow' });
        }
      } else if (activeContract || escrowAccount || (isEscrowEntry ? entry.delta >= 0 : entry.delta <= 0)) {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow payment and refund entries require a terminal zero-balance escrow' });
      }
    }
  });
  for (const [pairKey, accountDeltas] of transferPairDeltas) {
    const [firstAccountId, secondAccountId] = transferPairAccounts.get(pairKey)!;
    if (accountDeltas.size !== 2 || !accountDeltas.has(firstAccountId) || !accountDeltas.has(secondAccountId)
      || [...accountDeltas.values()].reduce((sum, delta) => sum + delta, 0) !== 0) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger'], message: `Transfer pair ${pairKey} does not conserve its resource` });
    }
  }
  for (const [monthIndex, count] of monthEntryCounts) {
    const cap = monthIndex === 0 ? M6_LEDGER_MONTH_ZERO_CAP : M6_LEDGER_MONTHLY_CAP;
    if (count > cap) context.addIssue({ code: 'custom', path: ['economy', 'ledger'], message: `Month ${monthIndex} exceeds its ledger detail bound ${cap}` });
  }
  for (const account of state.economy.accounts) {
    const expectedBalance = (checkpoint.balancesByAccountId[account.accountId] ?? 0) + (netByAccountId.get(account.accountId) ?? 0);
    if (account.balance !== expectedBalance) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: `Account ${account.accountId} does not reconcile with checkpoint and ledger` });
    }
  }
  const totalCurrency = state.economy.accounts.reduce((sum, account) =>
    account.resourceId === CURRENCY_RESOURCE_ID ? sum + account.balance : sum, 0);
  if (totalCurrency !== M6_TOTAL_CURRENCY) {
    context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: 'Settlement treasury plus escrow currency must total 144' });
  }
  const knownAccountIds = new Set(ledgerAccounts.keys());
  for (const accountId of new Set([...Object.keys(checkpoint.balancesByAccountId), ...ledgerResourceByAccountId.keys()])) {
    if (knownAccountIds.has(accountId)) continue;
    const reconstructedBalance = (checkpoint.balancesByAccountId[accountId] ?? 0) + (netByAccountId.get(accountId) ?? 0);
    if (reconstructedBalance !== 0 || !ledgerResourceByAccountId.has(accountId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'balancesByAccountId', accountId], message: 'A removed escrow must have zero reconstructed balance and ledger evidence' });
    }
  }
  const expectedWorldId = deriveStableId('world', canonicalJson([
    state.engineVersion, state.schemaVersion, state.content.hash, state.seed, state.origin,
  ]));
  if (state.worldId !== expectedWorldId) {
    context.addIssue({ code: 'custom', path: ['worldId'], message: 'M6 world ID must derive from version, content, seed and origin' });
  }
  const expectedControllerId = deriveStableId(
    'player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`,
  );
  if (state.controllerId !== expectedControllerId) {
    context.addIssue({ code: 'custom', path: ['controllerId'], message: 'Controller ID must derive from M6 world ID and seed' });
  }
}

function refineM6Boundary(state: M6WorldState, context: z.RefinementCtx): void {
  const markerSequence = state.worldUpgradedSequence;
  if (markerSequence < state.archiveFloorSequence || markerSequence > state.eventSequence) {
    context.addIssue({
      code: 'custom',
      path: ['worldUpgradedSequence'],
      message: 'World upgrade marker must lie inside the complete available archive',
    });
  }
  state.events.forEach((event, index) => {
    const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
    const isV6 = format === 6;
    if (event.sequence < markerSequence && isV6) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'No v6 event may precede the world upgrade marker' });
    }
    if (event.sequence > markerSequence && !isV6) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'Every event after the world upgrade marker must be v6' });
    }
    if (event.sequence === markerSequence) {
      if (event.type !== 'world_upgraded' || !isV6) {
        context.addIssue({ code: 'custom', path: ['events', index], message: 'The world upgrade sequence must hold the v6 world_upgraded marker' });
        return;
      }
      const payload = (event as unknown as {
        readonly payload?: { readonly targetOrigin?: unknown; readonly targetContentHash?: unknown };
      }).payload;
      if (payload?.targetOrigin !== state.origin) {
        context.addIssue({ code: 'custom', path: ['events', index, 'payload', 'targetOrigin'], message: 'Upgrade marker origin must match the world origin' });
      }
      if (payload?.targetContentHash !== state.content.hash) {
        context.addIssue({ code: 'custom', path: ['events', index, 'payload', 'targetContentHash'], message: 'Upgrade marker content hash must match the world content manifest' });
      }
    }
    if (isV6 && event.type === 'world_upgraded' && event.sequence !== markerSequence) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'Only the pinned v6 world_upgraded marker may use v6 world_upgraded' });
    }
  });
}

function refineM6Health(state: M6WorldState, context: z.RefinementCtx): void {
  const characterById = new Map<string, (typeof state.characters)[number]>(
    state.characters.map((character) => [character.characterId as string, character]),
  );
  const healthEntries = Object.entries(state.healthByCharacterId);
  if (healthEntries.length !== state.characters.length) {
    context.addIssue({ code: 'custom', path: ['healthByCharacterId'], message: 'Every character record needs exactly one health entry' });
  }
  for (const [key, health] of healthEntries) {
    if (health.characterId !== key || !characterById.has(key)) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key], message: 'Health key must equal its character ID and resolve to a character' });
    }
    const character = characterById.get(key);
    if (character?.status === 'deceased'
      && (health.vitality !== 0 || health.energy !== 0 || health.captivity !== null || health.injuries.length !== 0)) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key], message: 'Deceased characters have zero vitality and energy, no captivity and no injuries' });
    }
    for (const field of ['lastEscapeAttemptMonthIndex', 'lastCaptivityExitMonthIndex'] as const) {
      const month = health[field];
      if (month !== null && month > state.clock.monthIndex) {
        context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, field], message: 'Health month indices cannot be future-dated' });
      }
    }
    if (health.captivity === null) continue;
    const captorId = health.captivity.captorCharacterId;
    const captor = characterById.get(captorId);
    const captorHealth = state.healthByCharacterId[captorId] as HealthState | undefined;
    if (captorId === key || !captor || captor.status !== 'living') {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, 'captivity', 'captorCharacterId'], message: 'An active captor must be a distinct living character' });
    }
    if (captorHealth?.captivity) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, 'captivity', 'captorCharacterId'], message: 'An active captor cannot itself be captured' });
    }
    if (health.captivity.capturedMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, 'captivity', 'capturedMonthIndex'], message: 'Capture month cannot be future-dated' });
    }
    if (health.captivity.capturedMonthIndex <= (health.lastCaptivityExitMonthIndex ?? -1)) {
      context.addIssue({ code: 'custom', path: ['healthByCharacterId', key, 'captivity', 'capturedMonthIndex'], message: 'Active captivity must follow the last captivity exit' });
    }
  }
}

function refineM6Counters(state: M6WorldState, context: z.RefinementCtx): void {
  const currentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  const encounters = currentMonthEvents.filter((event) => event.type === 'combat_encounter_started').length;
  if (encounters !== state.currentMonthCombatEncounterCount) {
    context.addIssue({ code: 'custom', path: ['currentMonthCombatEncounterCount'], message: 'Current-month combat encounter count must match its retained month' });
  }
}

type M6DeathEventPayload = {
  readonly characterId: string;
  readonly deathMonthIndex: number;
  readonly cause: 'age' | 'combat';
};

function isRetainedM6DeathEvent(event: M6WorldState['events'][number]): boolean {
  const candidate = event as { readonly eventFormatVersion?: number | undefined; readonly type: string };
  return (candidate.eventFormatVersion === 4 || candidate.eventFormatVersion === 5
    || candidate.eventFormatVersion === 6) && candidate.type === 'character_died';
}

function refineM6DeathConsistency(state: M6WorldState, context: z.RefinementCtx): void {
  const characterById = new Map<string, (typeof state.characters)[number]>(
    state.characters.map((character) => [character.characterId as string, character]),
  );
  state.events.forEach((event, index) => {
    if (!isRetainedM6DeathEvent(event)) return;
    const payload = (event as unknown as { readonly payload: M6DeathEventPayload }).payload;
    const character = characterById.get(payload.characterId);
    if (character === undefined) {
      context.addIssue({ code: 'custom', path: ['events', index, 'payload', 'characterId'], message: 'A retained death event must name a known character record' });
      return;
    }
    if (character.status !== 'deceased'
      || character.deathMonthIndex !== payload.deathMonthIndex
      || character.deathCause !== payload.cause) {
      context.addIssue({ code: 'custom', path: ['events', index, 'payload', 'characterId'], message: 'A retained death event must agree with the character death state' });
    }
  });
}

// ---------------------------------------------------------------------------
// M6 civics invariants I-02 .. I-12 (design §4.2)
// ---------------------------------------------------------------------------

function refineM6SettlementsAndVillages(state: M6WorldState, context: z.RefinementCtx): void {
  const addIssue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
  const settlements = state.economy.settlements;
  const settlementsById = new Map(settlements.map((settlement) => [settlement.settlementId, settlement]));
  const officesById = new Map(state.politics.offices.map((office) => [office.officeId, office]));
  if (settlements.length < M6_MIN_SETTLEMENTS || settlements.length > M6_MAX_SETTLEMENTS) {
    addIssue(['economy', 'settlements'], `M6 requires ${M6_MIN_SETTLEMENTS} frozen plus up to ${M6_MAX_SETTLEMENTS} settlements`);
  }
  const frozenIds = Object.keys(M6_FROZEN_SETTLEMENT_PROVINCE_BY_ID);
  for (const frozenId of frozenIds) {
    const settlement = settlementsById.get(frozenId);
    if (!settlement) {
      addIssue(['economy', 'settlements'], `Missing frozen settlement ${frozenId}`);
    } else if (settlement.provinceId !== M6_FROZEN_SETTLEMENT_PROVINCE_BY_ID[frozenId]) {
      addIssue(['economy', 'settlements'], `Frozen settlement ${frozenId} must stay in its frozen province`);
    }
  }
  const frozenSet = new Set(frozenIds);
  const villageIds = new Set<string>();
  const serials = new Set<number>();
  for (const [index, village] of state.civics.villages.entries()) {
    if (villageIds.has(village.settlementId)) {
      addIssue(['civics', 'villages', index, 'settlementId'], 'Village settlement IDs must be unique');
    }
    villageIds.add(village.settlementId);
    if (serials.has(village.serial)) {
      addIssue(['civics', 'villages', index, 'serial'], 'Village serials must be unique');
    }
    serials.add(village.serial);
    const expectedSettlementId = civicsVillageSettlementId(village.serial);
    if (village.settlementId !== expectedSettlementId) {
      addIssue(['civics', 'villages', index, 'settlementId'], 'Village settlement ID must match its serial');
    }
    if (village.officeId !== civicsVillageOfficeId(village.serial)) {
      addIssue(['civics', 'villages', index, 'officeId'], 'Village office ID must match its serial');
    }
    const settlement = settlementsById.get(village.settlementId);
    if (!settlement) {
      addIssue(['civics', 'villages', index, 'settlementId'], 'Village settlement must exist in economy.settlements');
    } else if (settlement.provinceId !== village.provinceId) {
      addIssue(['civics', 'villages', index, 'provinceId'], 'Village province must match its economy settlement');
    }
    if (!PROVINCE_IDS.has(village.provinceId)) {
      addIssue(['civics', 'villages', index, 'provinceId'], 'Village province must be a frozen M3/M5 province');
    }
    if (village.parentSettlementId === village.settlementId || !settlementsById.has(village.parentSettlementId)) {
      addIssue(['civics', 'villages', index, 'parentSettlementId'], 'Village parent must be another existing settlement');
    }
    const office = officesById.get(village.officeId);
    if (!office || office.settlementId !== village.settlementId) {
      addIssue(['civics', 'villages', index, 'officeId'], 'Village office must exist for its settlement');
    } else {
      if (office.holderId !== village.governorCharacterId) {
        addIssue(['civics', 'villages', index, 'governorCharacterId'], 'Village governor must hold its authority office');
      }
      if (office.mutuallyExclusiveGroupId !== CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID) {
        addIssue(['civics', 'villages', index, 'officeId'], 'Village office must use the authority office exclusive group');
      }
    }
    if (state.politics.settlementAuthorityById[village.settlementId] !== village.officeId) {
      addIssue(['civics', 'villages', index, 'officeId'], 'Settlement authority must map the village to its office');
    }
    if (village.foundedMonthIndex > state.clock.monthIndex) {
      addIssue(['civics', 'villages', index, 'foundedMonthIndex'], 'Village founding month cannot be future-dated');
    }
  }
  if (settlements.length !== frozenIds.length + state.civics.villages.length) {
    addIssue(['civics', 'villages'], 'economy.settlements must equal the 6 frozen settlements plus civics.villages');
  }
  for (const settlement of settlements) {
    if (!frozenSet.has(settlement.settlementId) && !villageIds.has(settlement.settlementId)) {
      addIssue(['economy', 'settlements'], `Settlement ${settlement.settlementId} is neither frozen nor a village`);
    }
  }
  const provinceCounts = new Map<string, number>();
  for (const settlement of settlements) {
    const count = (provinceCounts.get(settlement.provinceId) ?? 0) + 1;
    provinceCounts.set(settlement.provinceId, count);
    if (count > M6_MAX_SETTLEMENTS_PER_PROVINCE) {
      addIssue(['economy', 'settlements'], `Province ${settlement.provinceId} exceeds ${M6_MAX_SETTLEMENTS_PER_PROVINCE} settlements`);
    }
  }
}

function refineM6Conservation(state: M6WorldState, context: z.RefinementCtx): void {
  const population = state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
  if (population + state.civics.casualtiesTotal !== M6_INITIAL_TOTAL_POPULATION) {
    context.addIssue({
      code: 'custom',
      path: ['civics', 'casualtiesTotal'],
      message: 'Settlement population plus casualtiesTotal must total 6000',
    });
  }
}

function refineM6Nations(state: M6WorldState, context: z.RefinementCtx): void {
  const addIssue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
  const settlements = new Set(state.economy.settlements.map((settlement) => settlement.settlementId));
  const clans = new Set(state.politics.clans.map((clan) => clan.clanId));
  const characterIds = new Set(state.characters.map((character) => character.characterId as string));
  const nationIds = new Set<string>();
  const claimed = new Set<string>();
  for (const [index, nation] of state.civics.nations.entries()) {
    if (nationIds.has(nation.nationId)) {
      addIssue(['civics', 'nations', index, 'nationId'], 'Nation IDs must be unique');
    }
    nationIds.add(nation.nationId);
    const serial = serialOf(nation.nationId, 'nation');
    if (serial === null) {
      addIssue(['civics', 'nations', index, 'nationId'], 'Nation ID must use formatSequenceId("nation", serial)');
    } else if (serial >= state.civics.nextNationSerial) {
      addIssue(['civics', 'nations', index, 'nationId'], 'Nation serial must be below nextNationSerial');
    }
    if (!clans.has(nation.rulingClanId)) {
      addIssue(['civics', 'nations', index, 'rulingClanId'], 'Nation ruling clan must exist in politics.clans');
    }
    if (nation.lastKnownRulerId !== null && !characterIds.has(nation.lastKnownRulerId)) {
      addIssue(['civics', 'nations', index, 'lastKnownRulerId'], 'Nation ruler must reference a character record');
    }
    if (nation.foundedMonthIndex > state.clock.monthIndex) {
      addIssue(['civics', 'nations', index, 'foundedMonthIndex'], 'Nation founding month cannot be future-dated');
    }
    if (nation.lastSecessionMonthIndex !== null && nation.lastSecessionMonthIndex > state.clock.monthIndex) {
      addIssue(['civics', 'nations', index, 'lastSecessionMonthIndex'], 'Nation secession month cannot be future-dated');
    }
    if (!nation.memberSettlementIds.includes(nation.capitalSettlementId)) {
      addIssue(['civics', 'nations', index, 'capitalSettlementId'], 'Nation capital must belong to its members');
    }
    const seenMembers = new Set<string>();
    for (const memberId of nation.memberSettlementIds) {
      if (seenMembers.has(memberId)) {
        addIssue(['civics', 'nations', index, 'memberSettlementIds'], 'Nation members must be unique');
      }
      seenMembers.add(memberId);
      if (!settlements.has(memberId)) {
        addIssue(['civics', 'nations', index, 'memberSettlementIds'], 'Nation member must be an existing settlement');
      }
      if (claimed.has(memberId)) {
        addIssue(['civics', 'nations', index, 'memberSettlementIds'], 'Each settlement must belong to exactly one active nation');
      }
      claimed.add(memberId);
    }
  }
  for (const settlement of state.economy.settlements) {
    if (!claimed.has(settlement.settlementId)) {
      addIssue(['civics', 'nations'], `Settlement ${settlement.settlementId} must belong to an active nation`);
    }
  }
}

function refineM6Institutions(state: M6WorldState, context: z.RefinementCtx): void {
  const addIssue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
  const settlements = new Set(state.economy.settlements.map((settlement) => settlement.settlementId));
  const characterIds = new Set(state.characters.map((character) => character.characterId as string));
  const knowledgeById = new Map(state.civics.knowledge.map((entry) => [entry.knowledgeId, entry]));
  const institutionIds = new Set<string>();
  const pairKeys = new Set<string>();
  const roleHolders = new Set<string>();
  for (const [index, institution] of state.civics.institutions.entries()) {
    if (institutionIds.has(institution.institutionId)) {
      addIssue(['civics', 'institutions', index, 'institutionId'], 'Institution IDs must be unique');
    }
    institutionIds.add(institution.institutionId);
    const serial = serialOf(institution.institutionId, 'institution');
    if (serial === null) {
      addIssue(['civics', 'institutions', index, 'institutionId'], 'Institution ID must use formatSequenceId("institution", serial)');
    } else if (serial >= state.civics.nextInstitutionSerial) {
      addIssue(['civics', 'institutions', index, 'institutionId'], 'Institution serial must be below nextInstitutionSerial');
    }
    if (!settlements.has(institution.settlementId)) {
      addIssue(['civics', 'institutions', index, 'settlementId'], 'Institution host settlement must exist');
    }
    if (!(CIVICS_BLUEPRINT_IDS as readonly string[]).includes(institution.blueprintId)) {
      addIssue(['civics', 'institutions', index, 'blueprintId'], 'Institution blueprint must be one of the 6 frozen blueprints');
    } else {
      const blueprintId = institution.blueprintId as CivicsBlueprintId;
      const pairKey = `${blueprintId}|${institution.settlementId}`;
      if (pairKeys.has(pairKey)) {
        addIssue(['civics', 'institutions', index, 'blueprintId'], 'A settlement may hold at most one non-dissolved institution per blueprint');
      }
      pairKeys.add(pairKey);
      const expectedSlots = CIVICS_BLUEPRINT_SLOT_IDS[blueprintId];
      const actualSlots = Object.keys(institution.roles);
      if (actualSlots.length !== expectedSlots.length
        || expectedSlots.some((slotId) => !Object.hasOwn(institution.roles, slotId))
        || actualSlots.some((slotId) => !expectedSlots.includes(slotId))) {
        addIssue(['civics', 'institutions', index, 'roles'], 'Institution roles must name exactly the blueprint slots');
      }
      for (const slotId of expectedSlots) {
        const holderId = institution.roles[slotId];
        if (holderId === null || holderId === undefined) continue;
        if (!characterIds.has(holderId)) {
          addIssue(['civics', 'institutions', index, 'roles', slotId], 'Institution role holder must reference a character record');
        }
        if (roleHolders.has(holderId)) {
          addIssue(['civics', 'institutions', index, 'roles', slotId], 'A character may hold at most one institution role');
        }
        roleHolders.add(holderId);
      }
      if (institution.status === 'active') {
        const requiredKnowledgeId = CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE[blueprintId];
        if (requiredKnowledgeId !== null && knowledgeById.get(requiredKnowledgeId)?.status !== 'known') {
          addIssue(['civics', 'institutions', index, 'status'], 'Active institution requires its blueprint knowledge unlock');
        }
      }
    }
    if (institution.foundedMonthIndex > state.clock.monthIndex) {
      addIssue(['civics', 'institutions', index, 'foundedMonthIndex'], 'Institution founding month cannot be future-dated');
    }
  }
}

function refineM6Knowledge(state: M6WorldState, context: z.RefinementCtx): void {
  const addIssue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
  const characterIds = new Set(state.characters.map((character) => character.characterId as string));
  const institutionsById = new Map(state.civics.institutions.map((entry) => [entry.institutionId, entry]));
  const initialKnowledge = new Set<string>(CIVICS_INITIAL_KNOWLEDGE_IDS);
  if (state.civics.knowledge.length !== CIVICS_KNOWLEDGE_IDS.length) {
    addIssue(['civics', 'knowledge'], `Knowledge must list exactly ${CIVICS_KNOWLEDGE_IDS.length} entries`);
  }
  const statusById = new Map<string, string>();
  state.civics.knowledge.forEach((entry, index) => {
    if (entry.knowledgeId !== CIVICS_KNOWLEDGE_IDS[index]) {
      addIssue(['civics', 'knowledge', index, 'knowledgeId'], 'Knowledge entries must follow the frozen content order');
    }
    statusById.set(entry.knowledgeId, entry.status);
    if (entry.status === 'unknown') {
      if (entry.inventedMonthIndex !== null || entry.inventorId !== null) {
        addIssue(['civics', 'knowledge', index], 'Unknown knowledge must not carry invention data');
      }
    } else {
      if (entry.inventedMonthIndex === null) {
        addIssue(['civics', 'knowledge', index, 'inventedMonthIndex'], 'Known or lost knowledge requires an inventedMonthIndex');
      } else if (entry.inventedMonthIndex > state.clock.monthIndex) {
        addIssue(['civics', 'knowledge', index, 'inventedMonthIndex'], 'Knowledge invention month cannot be future-dated');
      }
      if (entry.inventorId === null && !initialKnowledge.has(entry.knowledgeId)) {
        addIssue(['civics', 'knowledge', index, 'inventorId'], 'Known knowledge requires an inventor or an initial origin');
      }
      if (entry.inventorId !== null && !characterIds.has(entry.inventorId)) {
        addIssue(['civics', 'knowledge', index, 'inventorId'], 'Knowledge inventor must reference a character record');
      }
    }
    for (const carrierId of entry.carrierIds) {
      if (!characterIds.has(carrierId)) {
        addIssue(['civics', 'knowledge', index, 'carrierIds'], 'Knowledge carrier must reference a character record');
      }
    }
    if (entry.archivedInInstitutionId !== null) {
      const archive = institutionsById.get(entry.archivedInInstitutionId);
      if (!archive || archive.status !== 'active' || archive.blueprintId !== BLUEPRINT_ARCHIVE) {
        addIssue(['civics', 'knowledge', index, 'archivedInInstitutionId'], 'Archived knowledge must point at an active archive');
      }
    }
  });
  state.civics.knowledge.forEach((entry, index) => {
    if (entry.status !== 'known') return;
    const prerequisites = CIVICS_KNOWLEDGE_PREREQUISITES[entry.knowledgeId as CivicsKnowledgeId] ?? [];
    for (const prerequisiteId of prerequisites) {
      if (statusById.get(prerequisiteId) !== 'known') {
        addIssue(['civics', 'knowledge', index, 'status'], `Known knowledge ${entry.knowledgeId} requires prerequisite ${prerequisiteId} to be known`);
      }
    }
  });
}

function refineM6Research(state: M6WorldState, context: z.RefinementCtx): void {
  const addIssue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
  const institutionsById = new Map(state.civics.institutions.map((entry) => [entry.institutionId, entry]));
  const knowledgeById = new Map(state.civics.knowledge.map((entry) => [entry.knowledgeId, entry]));
  const projectIds = new Set<string>();
  const academyProjects = new Set<string>();
  const knowledgeProjects = new Set<string>();
  for (const [index, project] of state.civics.research.entries()) {
    if (projectIds.has(project.projectId)) {
      addIssue(['civics', 'research', index, 'projectId'], 'Project IDs must be unique');
    }
    projectIds.add(project.projectId);
    const serial = serialOf(project.projectId, 'project');
    if (serial === null) {
      addIssue(['civics', 'research', index, 'projectId'], 'Project ID must use formatSequenceId("project", serial)');
    } else if (serial >= state.civics.nextProjectSerial) {
      addIssue(['civics', 'research', index, 'projectId'], 'Project serial must be below nextProjectSerial');
    }
    const institution = institutionsById.get(project.institutionId);
    if (!institution || institution.blueprintId !== BLUEPRINT_ACADEMY || institution.status !== 'active') {
      addIssue(['civics', 'research', index, 'institutionId'], 'Research host must be an active academy');
    }
    if (academyProjects.has(project.institutionId)) {
      addIssue(['civics', 'research', index, 'institutionId'], 'Each academy may host at most one research project');
    }
    academyProjects.add(project.institutionId);
    if (knowledgeProjects.has(project.knowledgeId)) {
      addIssue(['civics', 'research', index, 'knowledgeId'], 'Each knowledge may be researched by at most one project');
    }
    knowledgeProjects.add(project.knowledgeId);
    const knowledge = knowledgeById.get(project.knowledgeId);
    if (!knowledge || knowledge.status === 'known') {
      addIssue(['civics', 'research', index, 'knowledgeId'], 'Research must target an unknown or lost knowledge entry');
    }
    const prerequisites = CIVICS_KNOWLEDGE_PREREQUISITES[project.knowledgeId as CivicsKnowledgeId] ?? [];
    for (const prerequisiteId of prerequisites) {
      if (knowledgeById.get(prerequisiteId)?.status !== 'known') {
        addIssue(['civics', 'research', index, 'knowledgeId'], `Research prerequisite ${prerequisiteId} must be known`);
      }
    }
    if (project.startedMonthIndex > state.clock.monthIndex) {
      addIssue(['civics', 'research', index, 'startedMonthIndex'], 'Research start month cannot be future-dated');
    }
  }
}

function refineM6Wars(state: M6WorldState, context: z.RefinementCtx): void {
  const addIssue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
  const nations = new Set(state.civics.nations.map((nation) => nation.nationId));
  const warIds = new Set<string>();
  const belligerents = new Set<string>();
  for (const [index, war] of state.civics.wars.entries()) {
    if (warIds.has(war.warId)) {
      addIssue(['civics', 'wars', index, 'warId'], 'War IDs must be unique');
    }
    warIds.add(war.warId);
    const serial = serialOf(war.warId, 'war');
    if (serial === null) {
      addIssue(['civics', 'wars', index, 'warId'], 'War ID must use formatSequenceId("war", serial)');
    } else if (serial >= state.civics.nextWarSerial) {
      addIssue(['civics', 'wars', index, 'warId'], 'War serial must be below nextWarSerial');
    }
    if (war.aggressorNationId === war.defenderNationId) {
      addIssue(['civics', 'wars', index, 'defenderNationId'], 'A nation cannot be at war with itself');
    }
    for (const nationId of [war.aggressorNationId, war.defenderNationId]) {
      if (!nations.has(nationId)) {
        addIssue(['civics', 'wars', index], 'Both war belligerents must be active nations');
      }
      if (belligerents.has(nationId)) {
        addIssue(['civics', 'wars', index], 'A nation may fight at most one war at a time');
      }
      belligerents.add(nationId);
    }
    if (war.declaredMonthIndex > state.clock.monthIndex) {
      addIssue(['civics', 'wars', index, 'declaredMonthIndex'], 'War declaration month cannot be future-dated');
    }
  }
  const trucePairs = new Set<string>();
  for (const [index, truce] of state.civics.truces.entries()) {
    if (compareStableIds(truce.nationIdLow, truce.nationIdHigh) >= 0) {
      addIssue(['civics', 'truces', index], 'Truce pairs must be ordered by stable nation ID');
    }
    const pairKey = `${truce.nationIdLow}|${truce.nationIdHigh}`;
    if (trucePairs.has(pairKey)) {
      addIssue(['civics', 'truces', index], 'Truce pairs must be unique');
    }
    trucePairs.add(pairKey);
    if (truce.untilMonthIndex <= state.clock.monthIndex) {
      addIssue(['civics', 'truces', index, 'untilMonthIndex'], 'Truces must end after the current month');
    }
  }
}

function refineM6CountersAndEnvelope(state: M6WorldState, context: z.RefinementCtx): void {
  const addIssue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
  const envelope = state.clock.monthIndex === 0 ? M6_MONTH_ZERO_ENVELOPE : M6_MAX_EVENTS;
  if (state.currentMonthEventCount > envelope) {
    addIssue(['currentMonthEventCount'], `Month ${state.clock.monthIndex} exceeds its M6 event envelope ${envelope}`);
  }
  const maxNationSerial = Math.max(0, ...state.civics.nations.map((nation) => serialOf(nation.nationId, 'nation') ?? 0));
  const maxInstitutionSerial = Math.max(0, ...state.civics.institutions.map((entry) => serialOf(entry.institutionId, 'institution') ?? 0));
  const maxWarSerial = Math.max(0, ...state.civics.wars.map((entry) => serialOf(entry.warId, 'war') ?? 0));
  const maxProjectSerial = Math.max(0, ...state.civics.research.map((entry) => serialOf(entry.projectId, 'project') ?? 0));
  const counters: Array<[string, number, number]> = [
    ['nextNationSerial', state.civics.nextNationSerial, maxNationSerial],
    ['nextInstitutionSerial', state.civics.nextInstitutionSerial, maxInstitutionSerial],
    ['nextWarSerial', state.civics.nextWarSerial, maxWarSerial],
    ['nextProjectSerial', state.civics.nextProjectSerial, maxProjectSerial],
  ];
  for (const [counter, value, maxSerial] of counters) {
    if (value <= maxSerial) {
      addIssue(['civics', counter], `${counter} must be strictly greater than the largest observed serial ${maxSerial}`);
    }
  }
}

export type M6WorldStateRefinementOptions = {
  readonly officeProvinceById?: Readonly<Record<string, string>>;
};

/**
 * Builds the strict schema-8 M6 world validator. It reuses the frozen exported
 * reference refinements, replays every M5 history invariant under the M6
 * constants, pins the single v6 world_upgraded boundary, and checks civics
 * invariants I-01..I-12 (design §4.2).
 */
export function createM6WorldStateSchema(
  officeProvinceById: Readonly<Record<string, string>> = M5_OFFICE_PROVINCE_BY_ID,
) {
  const officeProvinceMap = new Map(Object.entries(officeProvinceById));
  return m6WorldStateObjectSchema.superRefine((state, context) => {
    refineWorldStateReferences(state, context);
    refineM3ParentageReferences(state, context);
    refineM3InheritedHistory(state, context);
    refineM3GoalActivityReferences(state, context);
    refineM3PoliticsReferences(state, context, { officeProvinceById: officeProvinceMap });
    refineM6ContentReferences(state, context);
    refineM6Clans(state, context);
    refineM6ClanLeaders(state, context);
    refineM6BaseHistory(state, context);
    refineM6Boundary(state, context);
    refineM6Health(state, context);
    refineM6Counters(state, context);
    refineM6DeathConsistency(state, context);
    refineM6SettlementsAndVillages(state, context);
    refineM6Conservation(state, context);
    refineM6Nations(state, context);
    refineM6Institutions(state, context);
    refineM6Knowledge(state, context);
    refineM6Research(state, context);
    refineM6Wars(state, context);
    refineM6CountersAndEnvelope(state, context);
  });
}

export const m6WorldStateSchema = createM6WorldStateSchema();

export function hashM6WorldState(state: M6WorldState): string {
  return hashCanonical(state);
}

export function checkM6WorldInvariants(state: M6WorldState): string[] {
  const parsed = m6WorldStateSchema.safeParse(state);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
}

export function assertM6WorldInvariants(state: M6WorldState): void {
  const problems = checkM6WorldInvariants(state);
  if (problems.length > 0) throw new InvariantError(problems);
}
