/**
 * Historical selection window — pure predicate layer (design §5.2, I-19).
 *
 * `select_start_character` is the single M8 public command that is not part of
 * the frozen M7 command surface. The rule logic lives here as pure functions
 * over a projection object so neither the engine nor the monthly pipeline
 * needs to duplicate the window conditions; `m8Engine.ts` owns the single
 * dispatch branch and the single `historical_start_selected` event builder.
 *
 * Layer boundary (design §2.5): this module imports nothing from `core/m8*`,
 * persistence, workers or app. Callers inject the projection values.
 */

/** Closed rejection codes the selection command can return (design §5.2). */
export const HISTORICAL_SELECTION_REJECTION_CODES = Object.freeze([
  'HISTORICAL_SELECTION_CLOSED',
  'CHARACTER_UNAVAILABLE',
  'INVALID_COMMAND',
] as const);
export type HistoricalSelectionRejectionCode = (typeof HISTORICAL_SELECTION_REJECTION_CODES)[number];

/** Rejection codes produced by the pure predicate (INVALID_COMMAND is the envelope schema's job). */
export type HistoricalSelectionPredicateCode = Exclude<HistoricalSelectionRejectionCode, 'INVALID_COMMAND'>;

/** Closed historical-start menu (0 means `origin: 'new'`, design §5.1). */
export type HistoricalStartMonths = 0 | 60 | 120 | 180 | 240;

export type HistoricalCharacterStatus = 'living' | 'deceased' | 'missing';

export interface HistoricalSelectionProjection {
  /** World origin string (`new`, `historical:<N>`, `migrated:<hex>`, or branch/unknown labels). */
  readonly origin: string;
  /** Current world clock month (`state.clock.monthIndex`). */
  readonly monthIndex: number;
  /** Start month of the origin (`historicalStartMonthOf(origin)`), or null when closed. */
  readonly startMonth: number | null;
  /** Whether the retained start-month events already contain `historical_start_selected`. */
  readonly hasSelectionEventThisMonth: boolean;
  /** Target character status: living, deceased, or missing (unknown id). */
  readonly characterStatus: HistoricalCharacterStatus;
}

export type HistoricalSelectionDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: HistoricalSelectionPredicateCode };

/**
 * Maps an origin string to its start month: `new` → 0, `historical:<N>` → N
 * (closed menu), migrated/branch/unknown origins → null (window never opens).
 */
export function historicalStartMonthOf(origin: string): HistoricalStartMonths | null {
  switch (origin) {
    case 'new':
      return 0;
    case 'historical:60':
      return 60;
    case 'historical:120':
      return 120;
    case 'historical:180':
      return 180;
    case 'historical:240':
      return 240;
    default:
      return null;
  }
}

/**
 * True while a `historical:<N>` world is still being advanced through its
 * prehistory (monthIndex < N). Such transient states exist only in memory
 * inside `createM8World` and are never persisted before reaching month N.
 */
export function isPrehistoryInProgress(origin: string, monthIndex: number): boolean {
  const startMonth = historicalStartMonthOf(origin);
  return startMonth !== null && startMonth > 0 && monthIndex < startMonth;
}

/**
 * Decides whether `select_start_character` may apply (design §5.2):
 *   1. origin must be `new` or a menu `historical:<N>` with a matching start month;
 *   2. the clock must still sit in that exact start month;
 *   3. the start month must retain no `historical_start_selected` event;
 *   4. the target character must exist and be `living`.
 * Window conditions are checked before target availability so a closed window
 * always reports `HISTORICAL_SELECTION_CLOSED`.
 */
export function evaluateHistoricalSelection(projection: HistoricalSelectionProjection): HistoricalSelectionDecision {
  const expectedStartMonth = historicalStartMonthOf(projection.origin);
  if (expectedStartMonth === null || projection.startMonth !== expectedStartMonth) {
    return { allowed: false, code: 'HISTORICAL_SELECTION_CLOSED' };
  }
  if (projection.monthIndex !== expectedStartMonth || projection.hasSelectionEventThisMonth) {
    return { allowed: false, code: 'HISTORICAL_SELECTION_CLOSED' };
  }
  if (projection.characterStatus !== 'living') {
    return { allowed: false, code: 'CHARACTER_UNAVAILABLE' };
  }
  return { allowed: true };
}
