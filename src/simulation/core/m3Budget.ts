export const M3_MONTH_EVENT_CAP = 1_000;
export const M3_PUBLIC_COMMAND_EXECUTION_CAP = 64;
export const M3_MAX_PUBLIC_COMMAND_EVENTS = 5;
export const M3_MAX_MONTHLY_CONTRACT_EVENTS = 5;
export const M3_MAX_ACTIVE_CONTRACTS = 48;
export const M3_MAX_MIGRATION_EVENTS = 33;
export const M3_FIXED_SETTLEMENT_COUNT = 6;
export const M3_MAX_INITIALIZATION_EVENTS = 256;
export const M3_MAX_MONTHLY_LEDGER_ENTRIES = 468;
export const M3_MAX_MONTH_ZERO_LEDGER_ENTRIES = 256;
export const M3_MAX_LEDGER_DETAIL_SUFFIX_ENTRIES = 936;
export const M3_MAX_MONTH_ZERO_EVENTS = M3_MAX_INITIALIZATION_EVENTS + M3_PUBLIC_COMMAND_EXECUTION_CAP * M3_MAX_PUBLIC_COMMAND_EVENTS;

const ORDINARY_CLASS_CAPS = {
  inherited_pipeline: 322,
  economy_monthly: M3_FIXED_SETTLEMENT_COUNT,
  contract_monthly: M3_MAX_ACTIVE_CONTRACTS * M3_MAX_MONTHLY_CONTRACT_EVENTS,
  politics_monthly: 77,
  public_command: (M3_PUBLIC_COMMAND_EXECUTION_CAP - 1) * M3_MAX_PUBLIC_COMMAND_EVENTS,
} as const;

export const M3_ORDINARY_MONTH_ENVELOPE = Object.values(ORDINARY_CLASS_CAPS).reduce((sum, count) => sum + count, 0);

export type M3BudgetClass = keyof typeof ORDINARY_CLASS_CAPS | 'initialization' | 'migration';
export type M3BudgetSource = 'monthly' | 'public_command' | 'initialization' | 'migration';

export interface M3BudgetEmission {
  readonly budgetClass: M3BudgetClass;
  readonly source: M3BudgetSource;
  readonly commandExecutionId: string | null;
  readonly contractId: string | null;
  readonly settlementId: string | null;
}

export type M3BudgetFailure =
  | 'MONTH_EVENT_BUDGET_EXCEEDED'
  | 'PUBLIC_COMMAND_BUDGET_EXCEEDED'
  | 'BUDGET_HISTORY_INCOMPLETE'
  | 'LEDGER_MONTH_BUDGET_EXCEEDED';

export type M3BudgetResult = { readonly ok: true } | { readonly ok: false; readonly code: M3BudgetFailure };

const BUDGET_CLASSES = new Set<string>([...Object.keys(ORDINARY_CLASS_CAPS), 'initialization', 'migration']);
const BUDGET_SOURCES = new Set<string>(['monthly', 'public_command', 'initialization', 'migration']);

function fail(code: M3BudgetFailure): M3BudgetResult {
  return { ok: false, code };
}

/**
 * Checks fully archive-backed, classified M3 events plus unclassified copied M2 events.
 * The caller must derive both inputs from the complete durable month, not the rolling window.
 */
export function checkM3EventBudget(input: {
  readonly monthIndex: number;
  readonly historyComplete: boolean;
  readonly legacyEventCount: number;
  readonly activeContractIdsAtMonthEntry: readonly string[];
  readonly emissions: readonly M3BudgetEmission[];
}): M3BudgetResult {
  if (typeof input.historyComplete !== 'boolean') return fail('BUDGET_HISTORY_INCOMPLETE');
  if (!input.historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');
  if (!Number.isSafeInteger(input.monthIndex) || input.monthIndex < 0) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  if (!Array.isArray(input.emissions)) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  const legacyEventCount = input.legacyEventCount;
  if (!Number.isSafeInteger(legacyEventCount) || legacyEventCount < 0 || legacyEventCount > 97) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  if (!Array.isArray(input.activeContractIdsAtMonthEntry) || input.activeContractIdsAtMonthEntry.length > M3_MAX_ACTIVE_CONTRACTS) {
    return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  const activeContractIds = new Set(input.activeContractIdsAtMonthEntry);
  if (activeContractIds.size !== input.activeContractIdsAtMonthEntry.length
    || input.activeContractIdsAtMonthEntry.some((id) => typeof id !== 'string' || id.length === 0)) {
    return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  }

  const classCounts = new Map<M3BudgetClass, number>();
  const commandCounts = new Map<string, number>();
  const contractCounts = new Map<string, number>();
  const contractIds = new Set<string>();
  const executionIds = new Set<string>();
  const publicExecutionIds = new Set<string>();
  const monthlyExecutionIds = new Set<string>();
  const settlementIds = new Set<string>();
  let migrationEvents = 0;

  for (const item of input.emissions) {
    if (item === null || typeof item !== 'object') return fail('MONTH_EVENT_BUDGET_EXCEEDED');
    if (!BUDGET_CLASSES.has(item.budgetClass) || !BUDGET_SOURCES.has(item.source)) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
    if (
      (item.commandExecutionId !== null && (typeof item.commandExecutionId !== 'string' || item.commandExecutionId.length === 0))
      || (item.contractId !== null && (typeof item.contractId !== 'string' || item.contractId.length === 0))
      || (item.settlementId !== null && (typeof item.settlementId !== 'string' || item.settlementId.length === 0))
    ) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
    if (item.budgetClass === 'economy_monthly') {
      if (!item.settlementId || settlementIds.has(item.settlementId)) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
      settlementIds.add(item.settlementId);
    } else if (item.settlementId !== null) {
      return fail('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    if (item.source === 'initialization') {
      if (input.monthIndex !== 0 || item.budgetClass !== 'initialization' || item.commandExecutionId !== null || item.contractId !== null) {
        return fail('MONTH_EVENT_BUDGET_EXCEEDED');
      }
    } else if (item.source === 'migration') {
      if (item.budgetClass !== 'migration' || item.commandExecutionId !== null || item.contractId !== null) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
      migrationEvents += 1;
    } else if (item.source === 'public_command') {
      if (item.budgetClass !== 'public_command' || !item.commandExecutionId || item.contractId !== null) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
      executionIds.add(item.commandExecutionId);
      publicExecutionIds.add(item.commandExecutionId);
      const count = (commandCounts.get(item.commandExecutionId) ?? 0) + 1;
      commandCounts.set(item.commandExecutionId, count);
      if (count > M3_MAX_PUBLIC_COMMAND_EVENTS) return fail('PUBLIC_COMMAND_BUDGET_EXCEEDED');
    } else {
      if (input.monthIndex === 0 || item.budgetClass === 'initialization' || item.budgetClass === 'migration' || item.budgetClass === 'public_command' || !item.commandExecutionId) {
        return fail('MONTH_EVENT_BUDGET_EXCEEDED');
      }
      executionIds.add(item.commandExecutionId);
      monthlyExecutionIds.add(item.commandExecutionId);
      if (item.budgetClass === 'contract_monthly' && !item.contractId) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
      if (item.contractId !== null) {
        contractIds.add(item.contractId);
        const count = (contractCounts.get(item.contractId) ?? 0) + 1;
        contractCounts.set(item.contractId, count);
        if (count > M3_MAX_MONTHLY_CONTRACT_EVENTS) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
      }
    }
    classCounts.set(item.budgetClass, (classCounts.get(item.budgetClass) ?? 0) + 1);
  }

  if (executionIds.size > M3_PUBLIC_COMMAND_EXECUTION_CAP) return fail('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  const publicExecutionCap = input.monthIndex === 0
    ? M3_PUBLIC_COMMAND_EXECUTION_CAP
    : M3_PUBLIC_COMMAND_EXECUTION_CAP - 1;
  if (publicExecutionIds.size > publicExecutionCap) return fail('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  if (monthlyExecutionIds.size > 1) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  if ([...publicExecutionIds].some((id) => monthlyExecutionIds.has(id))) return fail('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  if (contractIds.size > M3_MAX_ACTIVE_CONTRACTS
    || [...contractIds].some((contractId) => !activeContractIds.has(contractId))) {
    return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  }

  const totalEvents = legacyEventCount + input.emissions.length;
  if (!Number.isSafeInteger(totalEvents)) return fail('MONTH_EVENT_BUDGET_EXCEEDED');

  if (migrationEvents > 0 || legacyEventCount > 0) {
    const effectiveTotal = Math.max(M3_MONTH_EVENT_CAP, legacyEventCount + migrationEvents);
    if (
      migrationEvents === 0
      || migrationEvents > M3_MAX_MIGRATION_EVENTS
      || (classCounts.get('initialization') ?? 0) > 0
      || totalEvents > effectiveTotal
    ) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
    if (monthlyExecutionIds.size === 1 && settlementIds.size !== M3_FIXED_SETTLEMENT_COUNT) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
    for (const [budgetClass, cap] of Object.entries(ORDINARY_CLASS_CAPS)) {
      const effectiveClassCap = budgetClass === 'public_command' && input.monthIndex === 0
        ? M3_PUBLIC_COMMAND_EXECUTION_CAP * M3_MAX_PUBLIC_COMMAND_EVENTS
        : cap;
      if ((classCounts.get(budgetClass as keyof typeof ORDINARY_CLASS_CAPS) ?? 0) > effectiveClassCap) {
        return fail(budgetClass === 'public_command' ? 'PUBLIC_COMMAND_BUDGET_EXCEEDED' : 'MONTH_EVENT_BUDGET_EXCEEDED');
      }
    }
    return { ok: true };
  }

  if (input.monthIndex === 0) {
    const initialization = classCounts.get('initialization') ?? 0;
    if (initialization > M3_MAX_INITIALIZATION_EVENTS || totalEvents > M3_MAX_MONTH_ZERO_EVENTS) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
    return { ok: true };
  }

  if (totalEvents > M3_MONTH_EVENT_CAP) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  if (monthlyExecutionIds.size === 1 && settlementIds.size !== M3_FIXED_SETTLEMENT_COUNT) return fail('MONTH_EVENT_BUDGET_EXCEEDED');
  for (const [budgetClass, cap] of Object.entries(ORDINARY_CLASS_CAPS)) {
    if ((classCounts.get(budgetClass as keyof typeof ORDINARY_CLASS_CAPS) ?? 0) > cap) {
      return fail(budgetClass === 'public_command' ? 'PUBLIC_COMMAND_BUDGET_EXCEEDED' : 'MONTH_EVENT_BUDGET_EXCEEDED');
    }
  }
  // The additive category ceilings sum to 960, below the 1,000-event archive ceiling.
  return { ok: true };
}

export function checkM3LedgerMonthBudget(monthIndex: number, entryCount: number, historyComplete: boolean): M3BudgetResult {
  if (typeof historyComplete !== 'boolean' || !historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');
  if (!Number.isSafeInteger(monthIndex) || monthIndex < 0 || !Number.isSafeInteger(entryCount) || entryCount < 0) {
    return fail('LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  const cap = monthIndex === 0 ? M3_MAX_MONTH_ZERO_LEDGER_ENTRIES : M3_MAX_MONTHLY_LEDGER_ENTRIES;
  return entryCount <= cap ? { ok: true } : fail('LEDGER_MONTH_BUDGET_EXCEEDED');
}

export function checkM3LedgerDetailSuffixBudget(monthIndex: number, entryCount: number, historyComplete: boolean): M3BudgetResult {
  if (typeof historyComplete !== 'boolean' || !historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');
  if (!Number.isSafeInteger(monthIndex) || monthIndex < 0 || !Number.isSafeInteger(entryCount) || entryCount < 0) {
    return fail('LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  const cap = monthIndex === 0
    ? M3_MAX_MONTH_ZERO_LEDGER_ENTRIES
    : monthIndex === 1
      ? M3_MAX_MONTH_ZERO_LEDGER_ENTRIES + M3_MAX_MONTHLY_LEDGER_ENTRIES
      : M3_MAX_LEDGER_DETAIL_SUFFIX_ENTRIES;
  return entryCount <= Math.min(cap, M3_MAX_LEDGER_DETAIL_SUFFIX_ENTRIES)
    ? { ok: true }
    : fail('LEDGER_MONTH_BUDGET_EXCEEDED');
}
