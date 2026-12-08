import { M3_MAX_MIGRATION_EVENTS, M3_MAX_MONTH_ZERO_EVENTS } from './m3Budget';

export type M4BudgetClass = 'initialization' | 'migration' | 'inherited_pipeline' | 'economy_monthly'
  | 'contract_monthly' | 'politics_monthly' | 'public_command' | 'combat' | 'captivity' | 'health_monthly';

export type M4BudgetSource = 'ordinary_command' | 'combat_command' | 'captivity_command' | 'advance' | 'initialization' | 'migration';

export interface M4BudgetEmission {
  readonly budgetClass: M4BudgetClass;
  readonly source: M4BudgetSource;
  readonly commandExecutionId: string | null;
  readonly contractId: string | null;
  readonly settlementId: string | null;
}

export type M4BudgetFailure = 'MONTH_EVENT_BUDGET_EXCEEDED' | 'PUBLIC_COMMAND_BUDGET_EXCEEDED';
export type M4BudgetResult = { readonly ok: true } | { readonly ok: false; readonly code: M4BudgetFailure };

export const M4_MONTH_EVENT_CAP = 1_200;
export const M4_PUBLIC_COMMAND_EXECUTION_CAP = 64;
export const M4_MAX_ORDINARY_COMMAND_EVENTS = 5;
export const M4_MAX_COMBAT_COMMAND_EVENTS = 266;
const M4_MAX_UNCLASSIFIED_LEGACY_EVENTS = 97;
const M4_MIGRATION_CLASS_CAP = M3_MAX_MIGRATION_EVENTS + 1;
const M4_MONTH_ZERO_EVENT_CAP = M3_MAX_MONTH_ZERO_EVENTS + 1;

const CLASS_CAPS: Readonly<Record<M4BudgetClass, number>> = {
  initialization: 256,
  migration: M4_MIGRATION_CLASS_CAP,
  inherited_pipeline: 322,
  economy_monthly: 6,
  contract_monthly: 240,
  politics_monthly: 77,
  public_command: 315,
  combat: 22,
  captivity: 128,
  health_monthly: 64,
};

const M4_BUDGET_SOURCE_CLASSES: Readonly<Record<M4BudgetSource, readonly M4BudgetClass[]>> = {
  ordinary_command: ['public_command'],
  combat_command: ['combat', 'inherited_pipeline', 'politics_monthly', 'contract_monthly', 'captivity'],
  captivity_command: ['captivity'],
  advance: ['inherited_pipeline', 'economy_monthly', 'contract_monthly', 'politics_monthly', 'captivity', 'health_monthly'],
  initialization: ['initialization'],
  migration: ['migration'],
};

export function isM4BudgetClassAllowedForSource(source: M4BudgetSource, budgetClass: M4BudgetClass): boolean {
  return M4_BUDGET_SOURCE_CLASSES[source].includes(budgetClass);
}

function isBudgetClass(value: unknown): value is M4BudgetClass {
  return typeof value === 'string' && Object.hasOwn(CLASS_CAPS, value);
}

function isBudgetSource(value: unknown): value is M4BudgetSource {
  return typeof value === 'string' && Object.hasOwn(M4_BUDGET_SOURCE_CLASSES, value);
}

function reject(code: M4BudgetFailure): M4BudgetResult {
  return { ok: false, code };
}

export function checkM4EventBudget(input: {
  readonly monthIndex: number;
  readonly historyComplete: boolean;
  readonly unclassifiedLegacyEvents: number;
  readonly emissions: readonly M4BudgetEmission[];
}): M4BudgetResult {
  if (input === null || typeof input !== 'object') return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  if (typeof input.historyComplete !== 'boolean' || !input.historyComplete) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  if (!Number.isSafeInteger(input.monthIndex) || input.monthIndex < 0 || !Array.isArray(input.emissions)) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (!Number.isSafeInteger(input.unclassifiedLegacyEvents) || input.unclassifiedLegacyEvents < 0
    || input.unclassifiedLegacyEvents > M4_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }

  const counts = new Map<M4BudgetClass, number>();
  const sourceByExecution = new Map<string, M4BudgetSource>();
  const eventCountByExecution = new Map<string, number>();
  const contractCounts = new Map<string, number>();
  const contractIds = new Set<string>();
  const settlementIds = new Set<string>();
  const combatExecutionIds = new Set<string>();

  for (const emission of input.emissions) {
    const budgetClass: unknown = emission?.budgetClass;
    const source: unknown = emission?.source;
    if (emission === null || typeof emission !== 'object'
      || !isBudgetClass(budgetClass)
      || !isBudgetSource(source)
      || !isM4BudgetClassAllowedForSource(source, budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    if (source === 'initialization' || source === 'migration') {
      if (emission.commandExecutionId !== null || emission.contractId !== null || emission.settlementId !== null
        || (source === 'initialization' && input.monthIndex !== 0)) {
        return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      }
    } else if (typeof emission.commandExecutionId !== 'string' || emission.commandExecutionId.length === 0) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    if (budgetClass === 'contract_monthly') {
      if (typeof emission.contractId !== 'string' || emission.contractId.length === 0 || emission.settlementId !== null) {
        return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      }
      const count = (contractCounts.get(emission.contractId) ?? 0) + 1;
      contractCounts.set(emission.contractId, count);
      contractIds.add(emission.contractId);
      if (count > 5) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      if (contractIds.size > 48) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    } else if (budgetClass === 'economy_monthly') {
      if (typeof emission.settlementId !== 'string' || !emission.settlementId || settlementIds.has(emission.settlementId) || emission.contractId !== null) {
        return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      }
      settlementIds.add(emission.settlementId);
    } else if (emission.contractId !== null || emission.settlementId !== null) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }

    const nextClassCount = (counts.get(budgetClass) ?? 0) + 1;
    counts.set(budgetClass, nextClassCount);
    if (input.monthIndex === 0 && !['initialization', 'migration', 'public_command'].includes(budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    const classCap = budgetClass === 'public_command' && input.monthIndex === 0 ? 320 : CLASS_CAPS[budgetClass];
    if (nextClassCount > classCap) return reject(budgetClass === 'public_command' ? 'PUBLIC_COMMAND_BUDGET_EXCEEDED' : 'MONTH_EVENT_BUDGET_EXCEEDED');
    if (source === 'combat_command') combatExecutionIds.add(emission.commandExecutionId!);

    if (emission.commandExecutionId !== null) {
      const previousSource = sourceByExecution.get(emission.commandExecutionId);
      if (previousSource !== undefined && previousSource !== source) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      sourceByExecution.set(emission.commandExecutionId, source);
      const count = (eventCountByExecution.get(emission.commandExecutionId) ?? 0) + 1;
      eventCountByExecution.set(emission.commandExecutionId, count);
      const cap = source === 'ordinary_command' ? M4_MAX_ORDINARY_COMMAND_EVENTS
        : source === 'combat_command' ? M4_MAX_COMBAT_COMMAND_EVENTS
          : source === 'captivity_command' ? 1 : Number.MAX_SAFE_INTEGER;
      if (count > cap) return reject(source === 'ordinary_command' ? 'PUBLIC_COMMAND_BUDGET_EXCEEDED' : 'MONTH_EVENT_BUDGET_EXCEEDED');
    }
  }

  if (combatExecutionIds.size > 1 || (combatExecutionIds.size > 0 && input.monthIndex === 0)) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (combatExecutionIds.size > 0 && (counts.get('combat') ?? 0) === 0) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  const publicCount = counts.get('public_command') ?? 0;
  const publicEventCap = input.monthIndex === 0 ? 320 : combatExecutionIds.size > 0 ? 310 : 315;
  if (publicCount > publicEventCap) return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  if (input.emissions.length + input.unclassifiedLegacyEvents > M4_MONTH_EVENT_CAP) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  if (input.monthIndex === 0 && input.emissions.length + input.unclassifiedLegacyEvents > M4_MONTH_ZERO_EVENT_CAP) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (input.unclassifiedLegacyEvents > 0 && (counts.get('migration') ?? 0) === 0) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }

  const executions = [...sourceByExecution.values()];
  const advanceCount = executions.filter((source) => source === 'advance').length;
  const migrationMonth = input.monthIndex > 0 && (counts.get('migration') ?? 0) > 0;
  if (advanceCount > 1
    || (input.monthIndex === 0 && advanceCount !== 0)
    || (input.monthIndex > 0 && !migrationMonth && advanceCount !== 1)) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (advanceCount === 1 && settlementIds.size !== 6) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  const nonAdvanceExecutionCap = input.monthIndex === 0 ? M4_PUBLIC_COMMAND_EXECUTION_CAP : M4_PUBLIC_COMMAND_EXECUTION_CAP - 1;
  if (sourceByExecution.size > nonAdvanceExecutionCap + advanceCount
    || executions.filter((source) => source !== 'advance').length > nonAdvanceExecutionCap) {
    return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  }
  return { ok: true };
}
