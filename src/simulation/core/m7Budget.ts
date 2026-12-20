import {
  M6_BUDGET_SOURCE_CLASSES,
  type M6BudgetSource,
} from './m6Budget';
import {
  M6_MAX_SETTLEMENTS,
  M6_MIN_SETTLEMENTS,
} from './m6Types';
import {
  M7_ARTIFACT_MONTHLY_CAP,
  M7_BREAKTHROUGH_MONTHLY_EVENTS_CAP,
  M7_CAPTIVITY_CAP,
  M7_CLAN_LEADERSHIP_CAP,
  M7_COMBAT_CAP,
  M7_CONTRACT_MONTHLY_CAP,
  M7_CREATURE_MONTHLY_CAP,
  M7_ECONOMY_MONTHLY_CAP,
  M7_EVENT_BUDGET_CLASSES,
  M7_HEALTH_MONTHLY_CAP,
  M7_INHERITED_PIPELINE_CAP,
  M7_INSTITUTION_MONTHLY_CAP,
  M7_KNOWLEDGE_MONTHLY_CAP,
  M7_MAX_ACTIVE_CONTRACTS,
  M7_MAX_CAPTIVITY_COMMAND_EVENTS,
  M7_MAX_COMBAT_COMMAND_EVENTS,
  M7_MAX_INITIALIZATION_EVENTS,
  M7_MAX_MIGRATION_EVENTS,
  M7_MAX_MIGRATION_SOURCE_MONTH_EVENTS,
  M7_MAX_MONTHLY_CONTRACT_EVENTS,
  M7_MAX_ORDINARY_COMMAND_EVENTS,
  M7_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  M7_MAX_PUBLIC_COMMAND_EXECUTIONS,
  M7_MAX_SANDBOX_COMMAND_EVENTS,
  M7_MAX_UNCLASSIFIED_LEGACY_EVENTS,
  M7_MONTH_EVENT_CAP,
  M7_MONTH_ZERO_ENVELOPE,
  M7_NATION_MONTHLY_CAP,
  M7_PACT_MONTHLY_CAP,
  M7_PLAYER_ACTION_CAP,
  M7_POLITICS_MONTHLY_CAP,
  M7_PUBLIC_COMMAND_CAP,
  M7_PUBLIC_COMMAND_ENCOUNTER_CAP,
  M7_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M7_REALM_MONTHLY_CAP,
  M7_RUIN_MONTHLY_CAP,
  M7_SANDBOX_CAP,
  M7_VILLAGE_MONTHLY_CAP,
  M7_WAR_MONTHLY_CAP,
  type M7BudgetClass,
} from './m7Types';

export { M7_EVENT_BUDGET_CLASSES } from './m7Types';
export type { M7BudgetClass } from './m7Types';

export type M7BudgetSource =
  | 'ordinary_command'
  | 'player_action_command'
  | 'sandbox_command'
  | 'combat_command'
  | 'captivity_command'
  | 'advance'
  | 'initialization'
  | 'migration';

export interface M7BudgetEmission {
  readonly budgetClass: M7BudgetClass;
  readonly source: M7BudgetSource;
  readonly commandExecutionId: string | null;
  readonly contractId: string | null;
  readonly settlementId: string | null;
}

export type M7BudgetFailure = 'MONTH_EVENT_BUDGET_EXCEEDED' | 'PUBLIC_COMMAND_BUDGET_EXCEEDED';
export type M7BudgetResult = { readonly ok: true } | { readonly ok: false; readonly code: M7BudgetFailure };

export const M7_MONTHLY_CLASS_CAPS: Readonly<Record<M7BudgetClass, number>> = Object.freeze({
  initialization: M7_MAX_INITIALIZATION_EVENTS,
  migration: M7_MAX_MIGRATION_EVENTS,
  inherited_pipeline: M7_INHERITED_PIPELINE_CAP,
  economy_monthly: M7_ECONOMY_MONTHLY_CAP,
  contract_monthly: M7_CONTRACT_MONTHLY_CAP,
  politics_monthly: M7_POLITICS_MONTHLY_CAP,
  public_command: M7_PUBLIC_COMMAND_CAP,
  combat: M7_COMBAT_CAP,
  captivity: M7_CAPTIVITY_CAP,
  health_monthly: M7_HEALTH_MONTHLY_CAP,
  clan_leadership: M7_CLAN_LEADERSHIP_CAP,
  sandbox: M7_SANDBOX_CAP,
  player_action: M7_PLAYER_ACTION_CAP,
  institution_monthly: M7_INSTITUTION_MONTHLY_CAP,
  village_monthly: M7_VILLAGE_MONTHLY_CAP,
  knowledge_monthly: M7_KNOWLEDGE_MONTHLY_CAP,
  nation_monthly: M7_NATION_MONTHLY_CAP,
  war_monthly: M7_WAR_MONTHLY_CAP,
  ruin_monthly: M7_RUIN_MONTHLY_CAP,
  artifact_monthly: M7_ARTIFACT_MONTHLY_CAP,
  creature_monthly: M7_CREATURE_MONTHLY_CAP,
  pact_monthly: M7_PACT_MONTHLY_CAP,
  realm_monthly: M7_REALM_MONTHLY_CAP,
  breakthrough_monthly: M7_BREAKTHROUGH_MONTHLY_EVENTS_CAP,
});

const m6SourceClasses = M6_BUDGET_SOURCE_CLASSES as Readonly<Record<M6BudgetSource, readonly M7BudgetClass[]>>;

export const M7_BUDGET_SOURCE_CLASSES: Readonly<Record<M7BudgetSource, readonly M7BudgetClass[]>> = Object.freeze({
  ordinary_command: ['public_command'],
  player_action_command: ['player_action'],
  sandbox_command: ['sandbox'],
  combat_command: m6SourceClasses.combat_command,
  captivity_command: ['captivity'],
  advance: [
    ...m6SourceClasses.advance,
    'ruin_monthly',
    'artifact_monthly',
    'creature_monthly',
    'pact_monthly',
    'realm_monthly',
    'breakthrough_monthly',
  ],
  initialization: ['initialization'],
  migration: ['migration'],
});

const M7_MONTH_ZERO_CLASSES: readonly M7BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];

export function isM7BudgetClassAllowedForSource(source: M7BudgetSource, budgetClass: M7BudgetClass): boolean {
  return M7_BUDGET_SOURCE_CLASSES[source].includes(budgetClass);
}

function isBudgetClass(value: unknown): value is M7BudgetClass {
  return typeof value === 'string' && (M7_EVENT_BUDGET_CLASSES as readonly string[]).includes(value);
}

function isBudgetSource(value: unknown): value is M7BudgetSource {
  return typeof value === 'string' && Object.hasOwn(M7_BUDGET_SOURCE_CLASSES, value);
}

function reject(code: M7BudgetFailure): M7BudgetResult {
  return { ok: false, code };
}

/**
 * Recomputes the 24-class `currentMonthBudgetCounts` table for one month from
 * retained events (design §2.5, §6.2, I-14). Fails closed on an unknown class.
 */
export function currentMonthBudgetCounts(
  events: readonly { readonly monthIndex: number; readonly budgetClass: M7BudgetClass }[],
  monthIndex: number,
): Record<M7BudgetClass, number> {
  const counts = Object.fromEntries(
    M7_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M7BudgetClass, number>;
  for (const event of events) {
    const budgetClass: unknown = event?.budgetClass;
    if (!isBudgetClass(budgetClass)) {
      throw new RangeError(`Unknown M7 budget class: ${String(budgetClass)}`);
    }
    if (event.monthIndex === monthIndex) counts[budgetClass] += 1;
  }
  return counts;
}

/**
 * Pure M7 monthly event budget guard (design §6.2). Mirrors the frozen M6
 * guard with the recomputed caps, the 6 new monthly classes and the 24-class
 * closed table. Unknown classes and mismatched sources fail closed.
 */
export function checkM7EventBudget(input: {
  readonly monthIndex: number;
  readonly historyComplete: boolean;
  readonly unclassifiedLegacyEvents: number;
  readonly migrationSourceMonthEventCount?: number;
  readonly emissions: readonly M7BudgetEmission[];
}): M7BudgetResult {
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
    || migrationSourceMonthEventCount > M7_MAX_MIGRATION_SOURCE_MONTH_EVENTS) {
    return reject('MONTH_EVENT_BUDGET_EXCEEDED');
  }

  const counts = new Map<M7BudgetClass, number>();
  const sourceByExecution = new Map<string, M7BudgetSource>();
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
      || !isM7BudgetClassAllowedForSource(source, budgetClass)) {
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
    if (input.monthIndex === 0 && !M7_MONTH_ZERO_CLASSES.includes(budgetClass)) {
      return reject('MONTH_EVENT_BUDGET_EXCEEDED');
    }
    const classCap = budgetClass === 'public_command' && input.monthIndex === 0
      ? M7_PUBLIC_COMMAND_MONTH_ZERO_CAP
      : M7_MONTHLY_CLASS_CAPS[budgetClass];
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
  const publicCount = counts.get('public_command') ?? 0;
  const publicEventCap = input.monthIndex === 0
    ? M7_PUBLIC_COMMAND_MONTH_ZERO_CAP
    : combatExecutionIds.size > 0 ? M7_PUBLIC_COMMAND_ENCOUNTER_CAP : M7_PUBLIC_COMMAND_CAP;
  if (publicCount > publicEventCap) return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');

  const totalEvents = input.emissions.length + input.unclassifiedLegacyEvents;
  const nominalCap = input.monthIndex === 0 ? M7_MONTH_ZERO_ENVELOPE : M7_MONTH_EVENT_CAP;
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
    ? M7_MAX_PUBLIC_COMMAND_EXECUTIONS
    : M7_MAX_PUBLIC_COMMAND_EXECUTIONS - 1;
  if (sourceByExecution.size > nonAdvanceExecutionCap + advanceCount
    || executions.filter((source) => source !== 'advance').length > nonAdvanceExecutionCap) {
    return reject('PUBLIC_COMMAND_BUDGET_EXCEEDED');
  }
  return { ok: true };
}
