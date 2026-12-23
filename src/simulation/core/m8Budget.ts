import type { M6BudgetSource } from './m6Budget';
import {
  M6_MAX_SETTLEMENTS,
  M6_MIN_SETTLEMENTS,
} from './m6Types';
import {
  M7_MONTHLY_CLASS_CAPS,
  M7_BUDGET_SOURCE_CLASSES,
} from './m7Budget';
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
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_BUDGET_CLASSES_BY_TYPE,
  M8_MAX_INITIALIZATION_EVENTS,
  M8_MAX_MIGRATION_EVENTS,
  M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M8_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M8_MONTH_EVENT_CAP,
  M8_MONTH_ZERO_ENVELOPE,
  M8_PUBLIC_COMMAND_CAP,
  M8_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M8_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  type M8BudgetClass,
  type M8EventType,
} from './m8Types';

export { M8_EVENT_BUDGET_CLASSES } from './m8Types';
export type { M8BudgetClass } from './m8Types';

export type M8BudgetSource = M6BudgetSource;

export interface M8BudgetEmission {
  readonly budgetClass: M8BudgetClass;
  readonly source: M8BudgetSource;
  readonly commandExecutionId: string | null;
  readonly contractId: string | null;
  readonly settlementId: string | null;
  /** Optional M8 event type; when given, its class mapping is enforced (I-20). */
  readonly eventType?: string;
}

export type M8BudgetFailure = 'MONTH_EVENT_BUDGET_EXCEEDED' | 'PUBLIC_COMMAND_BUDGET_EXCEEDED';
export type M8BudgetResult = { readonly ok: true } | { readonly ok: false; readonly code: M8BudgetFailure };

export const M8_MONTHLY_CLASS_CAPS: Readonly<Record<M8BudgetClass, number>> = Object.freeze({
  ...M7_MONTHLY_CLASS_CAPS,
  initialization: M8_MAX_INITIALIZATION_EVENTS,
  migration: M8_MAX_MIGRATION_EVENTS,
});

export const M8_BUDGET_SOURCE_CLASSES: Readonly<Record<M8BudgetSource, readonly M8BudgetClass[]>> = Object.freeze({
  ...(M7_BUDGET_SOURCE_CLASSES as Readonly<Record<M6BudgetSource, readonly M8BudgetClass[]>>),
});

const M8_MONTH_ZERO_CLASSES: readonly M8BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];

export function isM8BudgetClassAllowedForSource(source: M8BudgetSource, budgetClass: M8BudgetClass): boolean {
  return M8_BUDGET_SOURCE_CLASSES[source].includes(budgetClass);
}

function isBudgetClass(value: unknown): value is M8BudgetClass {
  return typeof value === 'string' && (M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(value);
}

function isBudgetSource(value: unknown): value is M8BudgetSource {
  return typeof value === 'string' && Object.hasOwn(M8_BUDGET_SOURCE_CLASSES, value);
}

function reject(code: M8BudgetFailure): M8BudgetResult {
  return { ok: false, code };
}

/**
 * Recomputes the 24-class `currentMonthBudgetCounts` table for one month from
 * retained events (design §9.3, I-20). Fails closed on an unknown class.
 */
export function currentMonthBudgetCounts(
  events: readonly { readonly monthIndex: number; readonly budgetClass: M8BudgetClass }[],
  monthIndex: number,
): Record<M8BudgetClass, number> {
  const counts = Object.fromEntries(
    M8_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M8BudgetClass, number>;
  for (const event of events) {
    const budgetClass: unknown = event?.budgetClass;
    if (!isBudgetClass(budgetClass)) {
      throw new RangeError(`Unknown M8 budget class: ${String(budgetClass)}`);
    }
    if (event.monthIndex === monthIndex) counts[budgetClass] += 1;
  }
  return counts;
}

/**
 * Pure M8 monthly event budget guard (design §9.3, I-20). Mirrors the frozen
 * M7 guard with the recomputed caps (531 initialization / 851 month-0
 * envelope / 56 migration) and the 24-class closed table. Unknown classes and
 * mismatched sources fail closed.
 */
export function checkM8EventBudget(input: {
  readonly monthIndex: number;
  readonly historyComplete: boolean;
  readonly unclassifiedLegacyEvents: number;
  readonly migrationSourceMonthEventCount?: number;
  readonly emissions: readonly M8BudgetEmission[];
}): M8BudgetResult {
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
    || migrationSourceMonthEventCount > M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }

  const counts = new Map<M8BudgetClass, number>();
  const sourceByExecution = new Map<string, M8BudgetSource>();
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
      || !isM8BudgetClassAllowedForSource(source, budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    const eventType: unknown = (emission as { readonly eventType?: unknown }).eventType;
    if (eventType !== undefined) {
      if (typeof eventType !== 'string') return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      if (Object.hasOwn(M8_EVENT_BUDGET_CLASSES_BY_TYPE, eventType)) {
        const allowed = M8_EVENT_BUDGET_CLASSES_BY_TYPE[eventType as M8EventType];
        if (!allowed.includes(budgetClass)) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
      }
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
    if (input.monthIndex === 0 && !M8_MONTH_ZERO_CLASSES.includes(budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    const classCap = budgetClass === 'public_command' && input.monthIndex === 0
      ? M8_PUBLIC_COMMAND_MONTH_ZERO_CAP
      : M8_MONTHLY_CLASS_CAPS[budgetClass];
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
  if (migrationEventCount > M8_MAX_MIGRATION_EVENTS) return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  const publicCount = counts.get('public_command') ?? 0;
  const publicEventCap = input.monthIndex === 0
    ? M8_PUBLIC_COMMAND_MONTH_ZERO_CAP
    : combatExecutionIds.size > 0 ? M8_PUBLIC_COMMAND_ENCOUNTER_CAP : M8_PUBLIC_COMMAND_CAP;
  if (publicCount > publicEventCap) return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');

  const totalEvents = input.emissions.length + input.unclassifiedLegacyEvents;
  const nominalCap = input.monthIndex === 0 ? M8_MONTH_ZERO_ENVELOPE : M8_MONTH_EVENT_CAP;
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
    ? M8_MAX_PUBLIC_COMMAND_EXECUTIONS
    : M8_MAX_PUBLIC_COMMAND_EXECUTIONS - 1;
  if (sourceByExecution.size > nonAdvanceExecutionCap + advanceCount
    || executions.filter((source) => source !== 'advance').length > nonAdvanceExecutionCap) {
    return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  }
  return { ok: true };
}
