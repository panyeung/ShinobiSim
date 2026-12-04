import { createM3MapRegistry } from '../../../src/simulation/core/registry';
import { createM3World } from '../../../src/simulation/core/state';
import { deriveStableId, formatSequenceId } from '../../../src/simulation/core/ids';
import type {
  EconomyAccount,
  EconomyLedgerEntry,
  EconomyResourceId,
  EconomyState,
  MonthlySettlementContent,
  SettlementAccount,
} from '../../../src/simulation/economy/index';

export const FOOD: EconomyResourceId = 'shinobi-m3:resource-food';
export const MATERIALS: EconomyResourceId = 'shinobi-m3:resource-materials';
export const CURRENCY: EconomyResourceId = 'shinobi-m3:resource-currency';
export const RESOURCE_IDS = [FOOD, MATERIALS, CURRENCY] as const;

export function settlementId(index: number): string {
  return `shinobi-m3:settlement-s${index + 1}`;
}

export function settlementAccountId(settlementIndex: number, resourceId: EconomyResourceId): string {
  return deriveStableId('account', `${settlementId(settlementIndex)}|${resourceId}`);
}

export function escrowAccountId(contractId: string, resourceId: EconomyResourceId): string {
  return deriveStableId('account', `escrow|${contractId}|${resourceId}`);
}

/** A valid pinned six-settlement economy slice with no commands applied yet. */
export function createEconomyFixture(): EconomyState {
  return structuredClone(createM3World({ seed: 'm3-economy-unit' }).economy);
}

export function accountOf(state: EconomyState, accountId: string): EconomyAccount {
  const account = state.accounts.find((candidate) => candidate.accountId === accountId);
  if (!account) throw new Error(`Missing fixture account ${accountId}`);
  return account;
}

export function settlementAccountOf(
  state: EconomyState,
  settlementIndex: number,
  resourceId: EconomyResourceId,
): SettlementAccount {
  const account = accountOf(state, settlementAccountId(settlementIndex, resourceId));
  if (account.kind !== 'settlement') throw new Error(`Fixture account ${account.accountId} is not a settlement account`);
  return account;
}

/** Rewrites a balance and its genesis checkpoint baseline so reconciliation holds. */
export function setSettlementBalance(
  state: EconomyState,
  settlementIndex: number,
  resourceId: EconomyResourceId,
  balance: number,
): void {
  const account = settlementAccountOf(state, settlementIndex, resourceId);
  account.balance = balance;
  state.ledgerCheckpoint.balancesByAccountId[account.accountId] = balance;
}

export function totalBalance(state: EconomyState, resourceId: EconomyResourceId): number {
  return state.accounts.reduce((sum, account) => account.resourceId === resourceId ? sum + account.balance : sum, 0);
}

export function pinnedMonthlyContent(): MonthlySettlementContent[] {
  return createM3MapRegistry().m3Map().settlements.map((settlement) => ({
    settlementId: settlement.settlementId,
    resources: settlement.economy.map((resource) => ({
      resourceId: resource.resourceId as EconomyResourceId,
      productionPerMonth: resource.productionPerMonth,
      consumptionPerMonth: resource.consumptionPerMonth,
    })),
  }));
}

/**
 * Appends production ledger entries for the first settlement's food account.
 * The account balance is raised in step with the delta so the slice stays
 * reconciled; only the entry count matters to the budget guards under test.
 */
export function addFoodLedgerEntries(
  state: EconomyState,
  monthIndex: number,
  count: number,
  commandExecutionId: EconomyLedgerEntry['commandExecutionId'] = null,
): void {
  const account = settlementAccountOf(state, 0, FOOD);
  for (let index = 0; index < count; index += 1) {
    state.ledgerSequence += 1;
    state.ledger.push({
      entryId: formatSequenceId('ledger', state.ledgerSequence),
      monthIndex,
      accountId: account.accountId,
      resourceId: FOOD,
      delta: 1,
      reason: 'production',
      counterpartyAccountId: null,
      contractId: null,
      commandExecutionId,
    });
  }
  account.balance += count;
}
