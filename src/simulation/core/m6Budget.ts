import {
  M6_CAPTIVITY_CAP,
  M6_CLAN_LEADERSHIP_CAP,
  M6_COMBAT_CAP,
  M6_CONTRACT_MONTHLY_CAP,
  M6_ECONOMY_MONTHLY_CAP,
  M6_HEALTH_MONTHLY_CAP,
  M6_INHERITED_PIPELINE_CAP,
  M6_INSTITUTION_MONTHLY_CAP,
  M6_KNOWLEDGE_MONTHLY_CAP,
  M6_MAX_ACTIVE_CONTRACTS,
  M6_MAX_CAPTIVITY_COMMAND_EVENTS,
  M6_MAX_COMBAT_COMMAND_EVENTS,
  M6_MAX_INITIALIZATION_EVENTS,
  M6_MAX_MIGRATION_EVENTS,
  M6_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M6_MAX_MONTHLY_CONTRACT_EVENTS,
  M6_MAX_ORDINARY_COMMAND_EVENTS,
  M6_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  M6_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M6_MAX_SANDBOX_COMMAND_EVENTS,
  M6_MAX_SETTLEMENTS,
  M6_MAX_UNCLASSIFIED_LEGACY_EVENTS,
  M6_MIN_SETTLEMENTS,
  M6_MONTH_EVENT_CAP,
  M6_MONTH_ZERO_ENVELOPE,
  M6_NATION_MONTHLY_CAP,
  M6_PLAYER_ACTION_CAP,
  M6_POLITICS_MONTHLY_CAP,
  M6_PUBLIC_COMMAND_CAP,
  M6_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M6_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M6_SANDBOX_CAP,
  M6_VILLAGE_MONTHLY_CAP,
  M6_WAR_MONTHLY_CAP,
} from './m6Types';
import type { M6BudgetClass } from './m6Types';

export {
  M6_CAPTIVITY_CAP,
  M6_CLAN_LEADERSHIP_CAP,
  M6_COMBAT_CAP,
  M6_CONTRACT_MONTHLY_CAP,
  M6_ECONOMY_MONTHLY_CAP,
  M6_ENCOUNTER_MONTH_ENVELOPE,
  M6_HEALTH_MONTHLY_CAP,
  M6_INDEPENDENT_CLASS_CAP_SUM,
  M6_INHERITED_PIPELINE_CAP,
  M6_INSTITUTION_MONTHLY_CAP,
  M6_KNOWLEDGE_MONTHLY_CAP,
  M6_NATION_MONTHLY_CAP,
  M6_NO_ENCOUNTER_MONTH_ENVELOPE,
  M6_PLAYER_ACTION_CAP,
  M6_POLITICS_MONTHLY_CAP,
  M6_PUBLIC_COMMAND_CAP,
  M6_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M6_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M6_SANDBOX_CAP,
  M6_VILLAGE_MONTHLY_CAP,
  M6_WAR_MONTHLY_CAP,
} from './m6Types';

export type { M6BudgetClass } from './m6Types';

export type M6BudgetSource =
  | 'ordinary_command'
  | 'player_action_command'
  | 'sandbox_command'
  | 'combat_command'
  | 'captivity_command'
  | 'advance'
  | 'initialization'
  | 'migration';

export interface M6BudgetEmission {
  readonly budgetClass: M6BudgetClass;
  readonly source: M6BudgetSource;
  readonly commandExecutionId: string | null;
  readonly contractId: string | null;
  readonly settlementId: string | null;
}

export type M6BudgetFailure = 'MONTH_EVENT_BUDGET_EXCEEDED' | 'PUBLIC_COMMAND_BUDGET_EXCEEDED';
export type M6BudgetResult = { readonly ok: true } | { readonly ok: false; readonly code: M6BudgetFailure };

export const M6_MONTHLY_CLASS_CAPS: Readonly<Record<M6BudgetClass, number>> = Object.freeze({
  initialization: M6_MAX_INITIALIZATION_EVENTS,
  migration: M6_MAX_MIGRATION_EVENTS,
  inherited_pipeline: M6_INHERITED_PIPELINE_CAP,
  economy_monthly: M6_ECONOMY_MONTHLY_CAP,
  contract_monthly: M6_CONTRACT_MONTHLY_CAP,
  politics_monthly: M6_POLITICS_MONTHLY_CAP,
  public_command: M6_PUBLIC_COMMAND_CAP,
  combat: M6_COMBAT_CAP,
  captivity: M6_CAPTIVITY_CAP,
  health_monthly: M6_HEALTH_MONTHLY_CAP,
  clan_leadership: M6_CLAN_LEADERSHIP_CAP,
  sandbox: M6_SANDBOX_CAP,
  player_action: M6_PLAYER_ACTION_CAP,
  institution_monthly: M6_INSTITUTION_MONTHLY_CAP,
  village_monthly: M6_VILLAGE_MONTHLY_CAP,
  knowledge_monthly: M6_KNOWLEDGE_MONTHLY_CAP,
  nation_monthly: M6_NATION_MONTHLY_CAP,
  war_monthly: M6_WAR_MONTHLY_CAP,
});

export const M6_BUDGET_SOURCE_CLASSES: Readonly<Record<M6BudgetSource, readonly M6BudgetClass[]>> = Object.freeze({
  ordinary_command: ['public_command'],
  player_action_command: ['player_action'],
  sandbox_command: ['sandbox'],
  combat_command: ['combat', 'inherited_pipeline', 'politics_monthly', 'contract_monthly', 'captivity', 'clan_leadership'],
  captivity_command: ['captivity'],
  advance: [
    'inherited_pipeline', 'economy_monthly', 'contract_monthly', 'politics_monthly', 'captivity',
    'health_monthly', 'clan_leadership', 'institution_monthly', 'village_monthly',
    'knowledge_monthly', 'nation_monthly', 'war_monthly',
  ],
  initialization: ['initialization'],
  migration: ['migration'],
});

const M6_MONTH_ZERO_CLASSES: readonly M6BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];

export function isM6BudgetClassAllowedForSource(source: M6BudgetSource, budgetClass: M6BudgetClass): boolean {
  return M6_BUDGET_SOURCE_CLASSES[source].includes(budgetClass);
}

function isBudgetClass(value: unknown): value is M6BudgetClass {
  return typeof value === 'string' && Object.hasOwn(M6_MONTHLY_CLASS_CAPS, value);
}

function isBudgetSource(value: unknown): value is M6BudgetSource {
  return typeof value === 'string' && Object.hasOwn(M6_BUDGET_SOURCE_CLASSES, value);
}

function reject(code: M6BudgetFailure): M6BudgetResult {
  return { ok: false, code };
}

/**
 * Pure M6 monthly event budget guard (design §7). Mirrors the frozen M5 guard
 * with the recomputed class caps, 5 new monthly classes and the 18-class
 * closed table. `migrationSourceMonthEventCount` carries the copied source
 * month size for a migration month; effectiveTotal = max(nominalCap,
 * sourceMonthCount + migrationEventCount).
 */
export function checkM6EventBudget(input: {
  readonly monthIndex: number;
  readonly historyComplete: boolean;
  readonly unclassifiedLegacyEvents: number;
  readonly migrationSourceMonthEventCount?: number;
  readonly emissions: readonly M6BudgetEmission[];
}): M6BudgetResult {
  if (input === null || typeof input !== 'object') return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  if (typeof input.historyComplete !== 'boolean' || !input.historyComplete) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (!Number.isSafeInteger(input.monthIndex) || input.monthIndex < 0 || !Array.isArray(input.emissions)) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (!Number.isSafeInteger(input.unclassifiedLegacyEvents) || input.unclassifiedLegacyEvents < 0
    || input.unclassifiedLegacyEvents > M6_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  const migrationSourceMonthEventCount = input.migrationSourceMonthEventCount ?? 0;
  if (!Number.isSafeInteger(migrationSourceMonthEventCount) || migrationSourceMonthEventCount < 0
    || migrationSourceMonthEventCount > M6_MAX_MIGRATION_SOURCE_MONTH_EVENTS) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }

  const counts = new Map<M6BudgetClass, number>();
  const sourceByExecution = new Map<string, M6BudgetSource>();
  const eventCountByExecution = new Map<string, number>();
  const contractCounts = new Map<string, number>();
  const contractIds = new Set<string>();
  const settlementIds = new Set<string>();
  const combatExecutionIds = new Set<string>();
  let migrationEventCount = 0;

  for (const emission of input.emissions) {
    const budgetClass: unknown = emission?.budgetClass;
    const source: unknown = emission?.source;
    if (emission === null || typeof emission !== 'object'
      || !isBudgetClass(budgetClass)
      || !isBudgetSource(source)
      || !isM6BudgetClassAllowedForSource(source, budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    if (source === 'initialization' || source === 'migration') {
      if (emission.commandExecutionId !== null || emission.contractId !== null || emission.settlementId !== null
        || (source === 'initialization' && input.monthIndex !== 0)) {
        return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      }
      if (source === 'migration') migrationEventCount += 1;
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
      if (count > M6_MAX_MONTHLY_CONTRACT_EVENTS) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      if (contractIds.size > M6_MAX_ACTIVE_CONTRACTS) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    } else if (budgetClass === 'economy_monthly') {
      if (typeof emission.settlementId !== 'string' || !emission.settlementId || settlementIds.has(emission.settlementId)
        || emission.contractId !== null) {
        return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      }
      settlementIds.add(emission.settlementId);
    } else if (emission.contractId !== null || emission.settlementId !== null) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }

    const nextClassCount = (counts.get(budgetClass) ?? 0) + 1;
    counts.set(budgetClass, nextClassCount);
    if (input.monthIndex === 0 && !M6_MONTH_ZERO_CLASSES.includes(budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    const classCap = budgetClass === 'public_command' && input.monthIndex === 0
      ? M6_PUBLIC_COMMAND_MONTH_ZERO_CAP
      : M6_MONTHLY_CLASS_CAPS[budgetClass];
    if (nextClassCount > classCap) {
      return reject(budgetClass === 'public_command' ? 'PUBLIC_COMMAND_BUDGET_EXCEEDED' : 'MONTH_EVENT_BUDGET_EXCEEDED');
    }
    if (source === 'combat_command') combatExecutionIds.add(emission.commandExecutionId!);

    if (emission.commandExecutionId !== null) {
      const previousSource = sourceByExecution.get(emission.commandExecutionId);
      if (previousSource !== undefined && previousSource !== source) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      sourceByExecution.set(emission.commandExecutionId, source);
      const count = (eventCountByExecution.get(emission.commandExecutionId) ?? 0) + 1;
      eventCountByExecution.set(emission.commandExecutionId, count);
      const cap = source === 'ordinary_command' ? M6_MAX_ORDINARY_COMMAND_EVENTS
        : source === 'combat_command' ? M6_MAX_COMBAT_COMMAND_EVENTS
          : source === 'captivity_command' ? M6_MAX_CAPTIVITY_COMMAND_EVENTS
            : source === 'player_action_command' ? M6_MAX_PLAYER_ACTION_COMMAND_EVENTS
              : source === 'sandbox_command' ? M6_MAX_SANDBOX_COMMAND_EVENTS
                : Number.MAX_SAFE_INTEGER;
      if (count > cap) {
        return reject(source === 'ordinary_command' ? 'PUBLIC_COMMAND_BUDGET_EXCEEDED' : 'MONTH_EVENT_BUDGET_EXCEEDED');
      }
    }
  }

  if (combatExecutionIds.size > 1 || (combatExecutionIds.size > 0 && input.monthIndex === 0)) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (combatExecutionIds.size > 0 && (counts.get('combat') ?? 0) === 0) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  const publicCount = counts.get('public_command') ?? 0;
  const publicEventCap = input.monthIndex === 0
    ? M6_PUBLIC_COMMAND_MONTH_ZERO_CAP
    : combatExecutionIds.size > 0 ? M6_PUBLIC_COMMAND_ENCOUNTER_CAP : M6_PUBLIC_COMMAND_CAP;
  if (publicCount > publicEventCap) return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');

  const totalEvents = input.emissions.length + input.unclassifiedLegacyEvents;
  const nominalCap = input.monthIndex === 0 ? M6_MONTH_ZERO_ENVELOPE : M6_MONTH_EVENT_CAP;
  const effectiveTotal = Math.max(nominalCap, migrationSourceMonthEventCount + migrationEventCount);
  if (totalEvents > effectiveTotal) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  if (migrationSourceMonthEventCount > 0 && migrationEventCount === 0) {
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
  if (advanceCount === 1 && (settlementIds.size < M6_MIN_SETTLEMENTS || settlementIds.size > M6_MAX_SETTLEMENTS)) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  const nonAdvanceExecutionCap = input.monthIndex === 0
    ? M6_MAX_PUBLIC_COMMAND_EXECUTIONS
    : M6_MAX_PUBLIC_COMMAND_EXECUTIONS - 1;
  if (sourceByExecution.size > nonAdvanceExecutionCap + advanceCount
    || executions.filter((source) => source !== 'advance').length > nonAdvanceExecutionCap) {
    return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  }
  return { ok: true };
}
