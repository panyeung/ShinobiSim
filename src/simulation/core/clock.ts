/** Year 1, month 1 is month index 0. Time advances in integer months only. */
export const EPOCH_YEAR = 1;
export const MONTHS_PER_YEAR = 12;
export const MAX_YEAR = 9999;
export const MAX_MONTH_INDEX = (MAX_YEAR - EPOCH_YEAR + 1) * MONTHS_PER_YEAR - 1;

export interface CalendarDate {
  readonly year: number;
  readonly month: number;
}

export function isMonthIndex(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_MONTH_INDEX
  );
}

export function monthIndexToCalendar(monthIndex: number): CalendarDate {
  if (!isMonthIndex(monthIndex)) {
    throw new RangeError(`Invalid month index: ${String(monthIndex)}`);
  }
  return {
    year: Math.floor(monthIndex / MONTHS_PER_YEAR) + EPOCH_YEAR,
    month: (monthIndex % MONTHS_PER_YEAR) + 1,
  };
}

export function calendarToMonthIndex(year: number, month: number): number {
  if (!Number.isInteger(year) || year < EPOCH_YEAR || year > MAX_YEAR) {
    throw new RangeError(`Invalid year: ${String(year)}`);
  }
  if (!Number.isInteger(month) || month < 1 || month > MONTHS_PER_YEAR) {
    throw new RangeError(`Invalid month: ${String(month)}`);
  }
  return (year - EPOCH_YEAR) * MONTHS_PER_YEAR + (month - 1);
}

export function formatCalendar(monthIndex: number): string {
  const { year, month } = monthIndexToCalendar(monthIndex);
  return `Year ${year}, Month ${month}`;
}
