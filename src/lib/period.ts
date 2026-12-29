import { format, isValid, parseISO, startOfYear, subDays, subMonths, subYears } from 'date-fns';

export const PERIOD_VALUES = ['1M', '3M', '6M', 'YTD', '1Y', '5Y', 'ALL', 'CUSTOM'] as const;
export type Period = (typeof PERIOD_VALUES)[number] | `YEAR:${number}`;

const YEAR_PERIOD_RE = /^YEAR:((?:19|20)\d{2})$/;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AVAILABLE_YEARS = 10;

export function isPeriod(v: unknown): v is Period {
  return typeof v === 'string' && ((PERIOD_VALUES as readonly string[]).includes(v) || YEAR_PERIOD_RE.test(v));
}

const day = (d: Date) => format(d, 'yyyy-MM-dd');

/**
 * Engine range for a period. `start` is the valuation date of the opening snapshot,
 * i.e. the day before the first day whose returns count; null = since inception.
 * Returns undefined for an incomplete, invalid, or inverted custom range, or a future/invalid year.
 */
export function periodRange(
  period: Period,
  today: Date,
  custom?: { from?: Date; to?: Date },
): { start: string | null; end: string } | undefined {
  if (!isValid(today)) return undefined;
  const end = day(today);
  switch (period) {
    case '1M':
      return { start: day(subMonths(today, 1)), end };
    case '3M':
      return { start: day(subMonths(today, 3)), end };
    case '6M':
      return { start: day(subMonths(today, 6)), end };
    case 'YTD':
      return { start: day(subDays(startOfYear(today), 1)), end };
    case '1Y':
      return { start: day(subYears(today, 1)), end };
    case '5Y':
      return { start: day(subYears(today, 5)), end };
    case 'ALL':
      return { start: null, end };
    case 'CUSTOM':
      return custom?.from && custom.to && isValid(custom.from) && isValid(custom.to) && day(custom.from) <= day(custom.to)
        ? { start: day(subDays(custom.from, 1)), end: day(custom.to) }
        : undefined;
    default: {
      const match = YEAR_PERIOD_RE.exec(period);
      if (!match) return undefined;
      const year = Number(match[1]);
      const currentYear = today.getFullYear();
      if (year > currentYear) return undefined;
      return {
        start: `${year - 1}-12-31`,
        end: year === currentYear ? end : `${year}-12-31`,
      };
    }
  }
}

/**
 * Descending list of complete prior calendar years back to `firstActivityDay`'s year,
 * capped at 10 years. Returns `[]` if `firstActivityDay` is undefined, invalid, or in/after `today`'s year.
 */
export function availableYears(firstActivityDay: string | undefined, today: Date): number[] {
  if (!firstActivityDay || !isValid(today) || !ISO_DAY_RE.test(firstActivityDay)) return [];
  const parsed = parseISO(firstActivityDay);
  if (!isValid(parsed)) return [];
  const firstYear = parsed.getFullYear();
  const lastCompleteYear = today.getFullYear() - 1;
  if (firstYear > lastCompleteYear) return [];
  const earliestYear = Math.max(firstYear, lastCompleteYear - MAX_AVAILABLE_YEARS + 1);
  const years: number[] = [];
  for (let y = lastCompleteYear; y >= earliestYear; y--) {
    years.push(y);
  }
  return years;
}
