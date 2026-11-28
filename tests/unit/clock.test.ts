import { describe, expect, it } from 'vitest';

import {
  EPOCH_YEAR,
  MAX_MONTH_INDEX,
  MAX_YEAR,
  MONTHS_PER_YEAR,
  calendarToMonthIndex,
  formatCalendar,
  isMonthIndex,
  monthIndexToCalendar,
} from '../../src/simulation/core/clock';

describe('integer month clock', () => {
  it('maps month index zero to the first month of the epoch year', () => {
    expect(EPOCH_YEAR).toBe(1);
    expect(MONTHS_PER_YEAR).toBe(12);
    expect(monthIndexToCalendar(0)).toEqual({ year: 1, month: 1 });
  });

  it('round-trips every month of a year', () => {
    for (let month = 1; month <= 12; month += 1) {
      const index = calendarToMonthIndex(3, month);
      expect(monthIndexToCalendar(index)).toEqual({ year: 3, month });
    }
  });

  it('formats a stable, locale-independent label', () => {
    expect(formatCalendar(0)).toBe('Year 1, Month 1');
    expect(formatCalendar(13)).toBe('Year 2, Month 2');
  });

  it('rejects out-of-range calendar input', () => {
    expect(() => calendarToMonthIndex(1, 0)).toThrow();
    expect(() => calendarToMonthIndex(1, 13)).toThrow();
    expect(() => calendarToMonthIndex(0, 1)).toThrow();
    expect(() => calendarToMonthIndex(MAX_YEAR + 1, 1)).toThrow();
    expect(() => monthIndexToCalendar(-1)).toThrow();
    expect(() => monthIndexToCalendar(MAX_MONTH_INDEX + 1)).toThrow();
    expect(() => formatCalendar(1.5)).toThrow();
  });

  it('reports validity for integer month indices only', () => {
    expect(isMonthIndex(0)).toBe(true);
    expect(isMonthIndex(MAX_MONTH_INDEX)).toBe(true);
    expect(isMonthIndex(-1)).toBe(false);
    expect(isMonthIndex(0.5)).toBe(false);
    expect(isMonthIndex(MAX_MONTH_INDEX + 1)).toBe(false);
  });
});
