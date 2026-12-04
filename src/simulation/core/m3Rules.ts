import { compareStableIds, formatSequenceId } from './ids';
import {
  M3_MAX_LEDGER_DETAIL_SUFFIX_ENTRIES,
  checkM3LedgerDetailSuffixBudget,
  checkM3LedgerMonthBudget,
  type M3BudgetFailure,
} from './m3Budget';
import type { M3WorldState } from './types';

export interface M3BirthAffiliationInput {
  readonly biologicalParentIds: readonly string[];
  readonly socialParentIds: readonly string[];
  readonly parents: readonly { readonly characterId: string; readonly status: 'living' | 'deceased' }[];
  readonly clanMemberships: readonly { readonly characterId: string; readonly clanId: string; readonly status: 'active' | 'inactive' }[];
  readonly memberships: readonly { readonly characterId: string; readonly officeId: string; readonly status: 'active' | 'inactive' }[];
}

export interface M3BirthAffiliation {
  readonly affiliationParentId: string | null;
  readonly inheritedClanId: string | null;
  readonly inheritedOfficeMembershipOfficeIds: readonly string[];
}

export function deriveM3BirthAffiliation(input: M3BirthAffiliationInput): M3BirthAffiliation {
  const parentIds = new Set([...input.biologicalParentIds, ...input.socialParentIds]);
  const affiliationParentId = input.parents
    .filter((parent) => parent.status === 'living' && parentIds.has(parent.characterId))
    .map((parent) => parent.characterId)
    .sort(compareStableIds)[0] ?? null;
  const inheritedClanId = input.clanMemberships
    .filter((membership) => membership.characterId === affiliationParentId && membership.status === 'active')
    .map((membership) => membership.clanId)
    .sort(compareStableIds)[0] ?? null;
  const inheritedOfficeMembershipOfficeIds = [...new Set(input.memberships
    .filter((membership) => membership.characterId === affiliationParentId && membership.status === 'active')
    .map((membership) => membership.officeId))].sort(compareStableIds);

  return { affiliationParentId, inheritedClanId, inheritedOfficeMembershipOfficeIds };
}

export type M3LedgerCheckpoint = M3WorldState['economy']['ledgerCheckpoint'];
export type M3LedgerEntry = M3WorldState['economy']['ledger'][number];

export type M3LedgerCompactionResult =
  | { readonly ok: true; readonly checkpoint: M3LedgerCheckpoint; readonly entries: readonly M3LedgerEntry[] }
  | { readonly ok: false; readonly code: M3BudgetFailure };

const invalidLedger = (): M3LedgerCompactionResult => ({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });

export function compactM3Ledger(input: {
  readonly currentMonthIndex: number;
  readonly checkpoint: M3LedgerCheckpoint;
  readonly entries: readonly M3LedgerEntry[];
  readonly historyComplete: boolean;
}): M3LedgerCompactionResult {
  if (input.historyComplete !== true) return { ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' };
  if (!input.checkpoint || typeof input.checkpoint !== 'object'
    || !input.checkpoint.balancesByAccountId || typeof input.checkpoint.balancesByAccountId !== 'object'
    || Object.values(input.checkpoint.balancesByAccountId).some((balance) =>
      !Number.isSafeInteger(balance) || balance < 0 || balance > 1_000_000_000)
    || !Number.isSafeInteger(input.currentMonthIndex) || input.currentMonthIndex < 0
    || !Number.isSafeInteger(input.checkpoint.throughSequence) || input.checkpoint.throughSequence < 0
    || !Array.isArray(input.entries)) return invalidLedger();

  let previousMonth = input.checkpoint.throughMonthIndex ?? -1;
  if (input.checkpoint.throughMonthIndex !== null
    && (!Number.isSafeInteger(input.checkpoint.throughMonthIndex)
      || input.checkpoint.throughMonthIndex < 0
      || input.checkpoint.throughMonthIndex > input.currentMonthIndex - 2)) return invalidLedger();
  if (input.checkpoint.throughMonthIndex === null && input.checkpoint.throughSequence !== 0) return invalidLedger();

  const monthCounts = new Map<number, number>();
  for (let index = 0; index < input.entries.length; index += 1) {
    const entry = input.entries[index]!;
    const expectedSequence = input.checkpoint.throughSequence + index + 1;
    if (!entry || typeof entry !== 'object'
      || !Number.isSafeInteger(expectedSequence)
      || entry.entryId !== formatSequenceId('ledger', expectedSequence)
      || !Number.isSafeInteger(entry.monthIndex)
      || entry.monthIndex <= (input.checkpoint.throughMonthIndex ?? -1)
      || entry.monthIndex < previousMonth
      || entry.monthIndex > input.currentMonthIndex
      || !Number.isSafeInteger(entry.delta)
      || entry.delta === 0
      || Math.abs(entry.delta) > 1_000_000_000
      || typeof entry.accountId !== 'string'
      || typeof entry.resourceId !== 'string') return invalidLedger();
    previousMonth = entry.monthIndex;
    monthCounts.set(entry.monthIndex, (monthCounts.get(entry.monthIndex) ?? 0) + 1);
  }

  for (const [monthIndex, count] of monthCounts) {
    if (!checkM3LedgerMonthBudget(monthIndex, count, true).ok) return invalidLedger();
  }

  const throughMonthIndex = input.currentMonthIndex >= 2 ? input.currentMonthIndex - 2 : input.checkpoint.throughMonthIndex;
  if (throughMonthIndex === null || throughMonthIndex <= (input.checkpoint.throughMonthIndex ?? -1)) {
    if (!checkM3LedgerDetailSuffixBudget(input.currentMonthIndex, input.entries.length, true).ok) return invalidLedger();
    return { ok: true, checkpoint: input.checkpoint, entries: input.entries };
  }

  const compacted = input.entries.filter((entry) => entry.monthIndex <= throughMonthIndex);
  const retained = input.entries.filter((entry) => entry.monthIndex > throughMonthIndex);
  const balancesByAccountId: Record<string, number> = { ...input.checkpoint.balancesByAccountId };
  for (const entry of compacted) {
    const balance = (balancesByAccountId[entry.accountId] ?? 0) + entry.delta;
    if (!Number.isSafeInteger(balance) || balance < 0 || balance > 1_000_000_000) return invalidLedger();
    balancesByAccountId[entry.accountId] = balance;
  }
  const finalBalances = { ...balancesByAccountId };
  for (const entry of retained) {
    const balance = (finalBalances[entry.accountId] ?? 0) + entry.delta;
    if (!Number.isSafeInteger(balance) || balance < 0 || balance > 1_000_000_000) return invalidLedger();
    finalBalances[entry.accountId] = balance;
  }
  const throughSequence = input.checkpoint.throughSequence + compacted.length;
  if (retained.length > M3_MAX_LEDGER_DETAIL_SUFFIX_ENTRIES
    || !checkM3LedgerDetailSuffixBudget(input.currentMonthIndex, retained.length, true).ok) return invalidLedger();

  return {
    ok: true,
    checkpoint: { throughMonthIndex, throughSequence, balancesByAccountId },
    entries: retained,
  };
}
