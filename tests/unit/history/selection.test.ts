import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  HISTORICAL_SELECTION_REJECTION_CODES,
  evaluateHistoricalSelection,
  historicalStartMonthOf,
  isPrehistoryInProgress,
  type HistoricalCharacterStatus,
  type HistoricalSelectionProjection,
} from '../../../src/simulation/history/selection';

function projection(overrides: Partial<HistoricalSelectionProjection> = {}): HistoricalSelectionProjection {
  return {
    origin: 'new',
    monthIndex: 0,
    startMonth: 0,
    hasSelectionEventThisMonth: false,
    characterStatus: 'living',
    ...overrides,
  };
}

describe('historical selection pure predicate (I-19, design §5.2)', () => {
  it('exports the closed rejection code table including INVALID_COMMAND', () => {
    expect([...HISTORICAL_SELECTION_REJECTION_CODES]).toEqual([
      'HISTORICAL_SELECTION_CLOSED', 'CHARACTER_UNAVAILABLE', 'INVALID_COMMAND',
    ]);
  });

  it('maps origins to their start month and keeps the closed menu', () => {
    expect(historicalStartMonthOf('new')).toBe(0);
    expect(historicalStartMonthOf('historical:60')).toBe(60);
    expect(historicalStartMonthOf('historical:120')).toBe(120);
    expect(historicalStartMonthOf('historical:180')).toBe(180);
    expect(historicalStartMonthOf('historical:240')).toBe(240);
    for (const origin of [
      `migrated:${'a'.repeat(64)}`,
      'historical:0', 'historical:30', 'historical:480', 'branch:main', 'new ', '', 'migrated:',
    ]) {
      expect(historicalStartMonthOf(origin), origin).toBeNull();
      expect(isPrehistoryInProgress(origin, 0), origin).toBe(false);
    }
  });

  it('allows a living selection only in the exact start month without a prior selection', () => {
    expect(evaluateHistoricalSelection(projection())).toEqual({ allowed: true });
    for (const [origin, startMonth] of [
      ['new', 0], ['historical:60', 60], ['historical:120', 120], ['historical:180', 180], ['historical:240', 240],
    ] as const) {
      expect(evaluateHistoricalSelection(projection({
        origin, monthIndex: startMonth, startMonth,
      })), origin).toEqual({ allowed: true });
    }
  });

  it('closes the window before and after the start month and on the start-month boundary', () => {
    for (const [origin, startMonth] of [
      ['historical:60', 60], ['historical:120', 120], ['historical:180', 180], ['historical:240', 240],
    ] as const) {
      for (const monthIndex of [0, 1, startMonth - 1, startMonth + 1, startMonth + 120]) {
        const decision = evaluateHistoricalSelection(projection({ origin, monthIndex, startMonth }));
        expect(decision, `${origin} at ${monthIndex}`).toEqual({ allowed: false, code: 'HISTORICAL_SELECTION_CLOSED' });
      }
    }
    for (const monthIndex of [1, 2, 60]) {
      expect(evaluateHistoricalSelection(projection({ monthIndex }))).toEqual({
        allowed: false, code: 'HISTORICAL_SELECTION_CLOSED',
      });
    }
  });

  it('closes the window when the start month already retains a selection event', () => {
    expect(evaluateHistoricalSelection(projection({ hasSelectionEventThisMonth: true }))).toEqual({
      allowed: false, code: 'HISTORICAL_SELECTION_CLOSED',
    });
    expect(evaluateHistoricalSelection(projection({
      origin: 'historical:120', monthIndex: 120, startMonth: 120, hasSelectionEventThisMonth: true,
    }))).toEqual({ allowed: false, code: 'HISTORICAL_SELECTION_CLOSED' });
  });

  it('keeps migrated, branch-like and unknown origins permanently closed', () => {
    for (const origin of [
      `migrated:${'b'.repeat(64)}`,
      'branch:main',
      'branch:derive_x',
      'historical:30',
      '',
    ]) {
      for (const startMonth of [null, 0, 60]) {
        expect(evaluateHistoricalSelection(projection({ origin, monthIndex: 0, startMonth })), origin).toEqual({
          allowed: false, code: 'HISTORICAL_SELECTION_CLOSED',
        });
      }
    }
  });

  it('rejects a projection whose startMonth disagrees with the origin', () => {
    expect(evaluateHistoricalSelection(projection({ startMonth: 60 }))).toEqual({
      allowed: false, code: 'HISTORICAL_SELECTION_CLOSED',
    });
    expect(evaluateHistoricalSelection(projection({ origin: 'historical:60', monthIndex: 60, startMonth: 0 }))).toEqual({
      allowed: false, code: 'HISTORICAL_SELECTION_CLOSED',
    });
    expect(evaluateHistoricalSelection(projection({ origin: 'historical:60', monthIndex: 60, startMonth: null }))).toEqual({
      allowed: false, code: 'HISTORICAL_SELECTION_CLOSED',
    });
  });

  it('maps deceased and missing targets to CHARACTER_UNAVAILABLE and keeps window precedence', () => {
    for (const characterStatus of ['deceased', 'missing'] as const) {
      expect(evaluateHistoricalSelection(projection({ characterStatus }))).toEqual({
        allowed: false, code: 'CHARACTER_UNAVAILABLE',
      });
      expect(evaluateHistoricalSelection(projection({
        origin: 'historical:60', monthIndex: 60, startMonth: 60, characterStatus,
      }))).toEqual({ allowed: false, code: 'CHARACTER_UNAVAILABLE' });
    }
    // Observer worlds have no controlled character, but the predicate only
    // judges the window and the target; a living target is still allowed.
    expect(evaluateHistoricalSelection(projection({ characterStatus: 'living' }))).toEqual({ allowed: true });
    // Window errors win over target availability.
    expect(evaluateHistoricalSelection(projection({ characterStatus: 'deceased', monthIndex: 1 }))).toEqual({
      allowed: false, code: 'HISTORICAL_SELECTION_CLOSED',
    });
    expect(evaluateHistoricalSelection(projection({
      characterStatus: 'missing', hasSelectionEventThisMonth: true,
    }))).toEqual({ allowed: false, code: 'HISTORICAL_SELECTION_CLOSED' });
  });

  it('tracks in-progress prehistory only for historical origins below their start month', () => {
    expect(isPrehistoryInProgress('new', 0)).toBe(false);
    expect(isPrehistoryInProgress('historical:60', 0)).toBe(true);
    expect(isPrehistoryInProgress('historical:60', 59)).toBe(true);
    expect(isPrehistoryInProgress('historical:60', 60)).toBe(false);
    expect(isPrehistoryInProgress('historical:60', 61)).toBe(false);
    expect(isPrehistoryInProgress('historical:240', 239)).toBe(true);
    expect(isPrehistoryInProgress('historical:240', 240)).toBe(false);
    expect(isPrehistoryInProgress(`migrated:${'c'.repeat(64)}`, 0)).toBe(false);
  });

  it('matches the truth-table oracle across generated projections', () => {
    const origins = [
      'new', 'historical:60', 'historical:120', 'historical:180', 'historical:240',
      `migrated:${'d'.repeat(64)}`, 'branch:main', 'historical:30', '',
    ];
    fc.assert(fc.property(
      fc.constantFrom(...origins),
      fc.integer({ min: 0, max: 300 }),
      fc.constantFrom(null, 0, 60, 120, 180, 240, 30),
      fc.boolean(),
      fc.constantFrom<HistoricalCharacterStatus>('living', 'deceased', 'missing'),
      (origin, monthIndex, startMonth, hasSelectionEventThisMonth, characterStatus) => {
        const expectedStart = origin === 'new' ? 0
          : origin === 'historical:60' ? 60
            : origin === 'historical:120' ? 120
              : origin === 'historical:180' ? 180
                : origin === 'historical:240' ? 240
                  : null;
        const windowOpen = expectedStart !== null
          && startMonth === expectedStart
          && monthIndex === expectedStart
          && !hasSelectionEventThisMonth;
        const decision = evaluateHistoricalSelection({
          origin, monthIndex, startMonth, hasSelectionEventThisMonth, characterStatus,
        });
        if (!windowOpen) {
          expect(decision).toEqual({ allowed: false, code: 'HISTORICAL_SELECTION_CLOSED' });
        } else if (characterStatus !== 'living') {
          expect(decision).toEqual({ allowed: false, code: 'CHARACTER_UNAVAILABLE' });
        } else {
          expect(decision).toEqual({ allowed: true });
        }
      },
    ), { seed: 20261222, numRuns: 80 });
  });
});
