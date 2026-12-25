import type { M6BudgetSource } from './m6Budget';
import {
  M6_MAX_SETTLEMENTS,
  M6_MIN_SETTLEMENTS,
} from './m6Types';
import {
  M8_BUDGET_SOURCE_CLASSES,
  M8_MONTHLY_CLASS_CAPS,
} from './m8Budget';
import {
  M7_MAX_ACTIVE_CONTRACTS,
  M7_MAX_CAPTIVITY_COMMAND_EVENTS,
  M7_MAX_COMBAT_COMMAND_EVENTS,
  M7_MAX_MONTHLY_CONTRACT_EVENTS,
  M7_MAX_ORDINARY_COMMAND_EVENTS,
  M7_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  M7_MAX_SANDBOX_COMMAND_EVENTS,
  M7_MAX_UNCLASSIFIED_LEGACY_EVENTS,
} from './m7Types';
import {
  M9_EVENT_BUDGET_CLASSES,
  M9_EVENT_BUDGET_CLASSES_BY_TYPE,
  M9_MAX_INITIALIZATION_EVENTS,
  M9_MAX_MIGRATION_EVENTS,
  M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M9_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M9_MONTH_EVENT_CAP,
  M9_MONTH_ZERO_ENVELOPE,
  M9_PUBLIC_COMMAND_CAP,
  M9_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M9_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M9_RULE_MONTHLY_CAP,
  type M9BudgetClass,
  type M9EventType,
} from './m9Types';

export { M9_EVENT_BUDGET_CLASSES } from './m9Types';
export type { M9BudgetClass } from './m9Types';

export type M9BudgetSource = M6BudgetSource;

export interface M9BudgetEmission {
  readonly budgetClass: M9BudgetClass;
  readonly source: M9BudgetSource;
  readonly commandExecutionId: string | null;
  readonly contractId: string | null;
  readonly settlementId: string | null;
  /** Optional M9 event type; when given, its class mapping is enforced (I-33). */
  readonly eventType?: string;
}

export type M9BudgetFailure = 'MONTH_EVENT_BUDGET_EXCEEDED' | 'PUBLIC_COMMAND_BUDGET_EXCEEDED';
export type M9BudgetResult = { readonly ok: true } | { readonly ok: false; readonly code: M9BudgetFailure };

export const M9_MONTHLY_CLASS_CAPS: Readonly<Record<M9BudgetClass, number>> = Object.freeze({
  ...M8_MONTHLY_CLASS_CAPS,
  initialization: M9_MAX_INITIALIZATION_EVENTS,
  migration: M9_MAX_MIGRATION_EVENTS,
  rule_monthly: M9_RULE_MONTHLY_CAP,
});

export const M9_BUDGET_SOURCE_CLASSES: Readonly<Record<M9BudgetSource, readonly M9BudgetClass[]>> = Object.freeze({
  ...(M8_BUDGET_SOURCE_CLASSES as Readonly<Record<M6BudgetSource, readonly M9BudgetClass[]>>),
  advance: Object.freeze([...M8_BUDGET_SOURCE_CLASSES.advance, 'rule_monthly'] as const),
});

const M9_MONTH_ZERO_CLASSES: readonly M9BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];

export function isM9BudgetClassAllowedForSource(source: M9BudgetSource, budgetClass: M9BudgetClass): boolean {
  return M9_BUDGET_SOURCE_CLASSES[source].includes(budgetClass);
}

function isBudgetClass(value: unknown): value is M9BudgetClass {
  return typeof value === 'string' && (M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(value);
}

function isBudgetSource(value: unknown): value is M9BudgetSource {
  return typeof value === 'string' && Object.hasOwn(M9_BUDGET_SOURCE_CLASSES, value);
}

function reject(code: M9BudgetFailure): M9BudgetResult {
  return { ok: false, code };
}

/**
 * Recomputes the 25-class `currentMonthBudgetCounts` table for one month from
 * retained events (design §8.3, I-33). Fails closed on an unknown class.
 */
export function currentMonthBudgetCounts(
  events: readonly { readonly monthIndex: number; readonly budgetClass: M9BudgetClass }[],
  monthIndex: number,
): Record<M9BudgetClass, number> {
  const counts = Object.fromEntries(
    M9_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M9BudgetClass, number>;
  for (const event of events) {
    const budgetClass: unknown = event?.budgetClass;
    if (!isBudgetClass(budgetClass)) {
      throw new RangeError(`Unknown M9 budget class: ${String(budgetClass)}`);
    }
    if (event.monthIndex === monthIndex) counts[budgetClass] += 1;
  }
  return counts;
}

/**
 * Pure M9 monthly event budget guard (design §8.3, I-33). Mirrors the frozen
 * M8 guard with the recomputed caps (532 initialization / 852 month-0
 * envelope / 57 migration / +32 rule_monthly) and the 25-class closed table.
 * Unknown classes, unknown event types and mismatched sources fail closed.
 */
export function checkM9EventBudget(input: {
  readonly monthIndex: number;
  readonly historyComplete: boolean;
  readonly unclassifiedLegacyEvents: number;
  readonly migrationSourceMonthEventCount?: number;
  readonly emissions: readonly M9BudgetEmission[];
}): M9BudgetResult {
  if (input === null || typeof input !== 'object') return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  if (typeof input.historyComplete !== 'boolean' || !input.historyComplete) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (!Number.isSafeInteger(input.monthIndex) || input.monthIndex < 0 || !Array.isArray(input.emissions)) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  if (!Number.isSafeInteger(input.unclassifiedLegacyEvents) || input.unclassifiedLegacyEvents < 0
    || input.unclassifiedLegacyEvents > M7_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }
  const migrationSourceMonthEventCount = input.migrationSourceMonthEventCount ?? 0;
  if (!Number.isSafeInteger(migrationSourceMonthEventCount) || migrationSourceMonthEventCount < 0
    || migrationSourceMonthEventCount > M9_MAX_MIGRATION_SOURCE_MONTH_EVENTS) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }

  const counts = new Map<M9BudgetClass, number>();
  const sourceByExecution = new Map<string, M9BudgetSource>();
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
      || !isM9BudgetClassAllowedForSource(source, budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    const eventType: unknown = (emission as { readonly eventType?: unknown }).eventType;
    if (eventType !== undefined) {
      if (typeof eventType !== 'string' || !Object.hasOwn(M9_EVENT_BUDGET_CLASSES_BY_TYPE, eventType)) {
        return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      }
      const allowed = M9_EVENT_BUDGET_CLASSES_BY_TYPE[eventType as M9EventType];
      if (!allowed.includes(budgetClass)) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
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
      if (count > M7_MAX_MONTHLY_CONTRACT_EVENTS) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      if (contractIds.size > M7_MAX_ACTIVE_CONTRACTS) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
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
    if (input.monthIndex === 0 && !M9_MONTH_ZERO_CLASSES.includes(budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    const classCap = budgetClass === 'public_command' && input.monthIndex === 0
      ? M9_PUBLIC_COMMAND_MONTH_ZERO_CAP
      : M9_MONTHLY_CLASS_CAPS[budgetClass];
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
      const cap = source === 'ordinary_command' ? M7_MAX_ORDINARY_COMMAND_EVENTS
        : source === 'combat_command' ? M7_MAX_COMBAT_COMMAND_EVENTS
          : source === 'captivity_command' ? M7_MAX_CAPTIVITY_COMMAND_EVENTS
            : source === 'player_action_command' ? M7_MAX_PLAYER_ACTION_COMMAND_EVENTS
              : source === 'sandbox_command' ? M7_MAX_SANDBOX_COMMAND_EVENTS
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
  if (migrationEventCount > M9_MAX_MIGRATION_EVENTS) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  const publicCount = counts.get('public_command') ?? 0;
  const publicEventCap = input.monthIndex === 0
    ? M9_PUBLIC_COMMAND_MONTH_ZERO_CAP
    : combatExecutionIds.size > 0 ? M9_PUBLIC_COMMAND_ENCOUNTER_CAP : M9_PUBLIC_COMMAND_CAP;
  if (publicCount > publicEventCap) return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');

  const totalEvents = input.emissions.length + input.unclassifiedLegacyEvents;
  const nominalCap = input.monthIndex === 0 ? M9_MONTH_ZERO_ENVELOPE : M9_MONTH_EVENT_CAP;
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
    ? M9_MAX_PUBLIC_COMMAND_EXECUTIONS
    : M9_MAX_PUBLIC_COMMAND_EXECUTIONS - 1;
  if (sourceByExecution.size > nonAdvanceExecutionCap + advanceCount
    || executions.filter((source) => source !== 'advance').length > nonAdvanceExecutionCap) {
    return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  }
  return { ok: true };
}
