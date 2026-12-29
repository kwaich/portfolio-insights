import { describe, expect, it } from 'vitest';
import { availableYears, isPeriod, periodRange, type Period } from './period';

const today = new Date(2026, 9, 5); // 5 Oct 2026, local time

describe('isPeriod', () => {
  it('accepts valid period strings and rejects invalid values', () => {
    for (const p of ['1M', '3M', '6M', 'YTD', '1Y', '5Y', 'ALL', 'CUSTOM', 'YEAR:2025', 'YEAR:1999', 'YEAR:2027']) {
      expect(isPeriod(p)).toBe(true);
    }
    expect(isPeriod('2Y')).toBe(false);
    expect(isPeriod('YEAR:abcd')).toBe(false);
    expect(isPeriod('YEAR:1899')).toBe(false);
    expect(isPeriod('YEAR:20250')).toBe(false);
    expect(isPeriod('')).toBe(false);
    expect(isPeriod(null)).toBe(false);
    expect(isPeriod(123)).toBe(false);
  });
});

describe('periodRange', () => {
  it('YTD opens on the last day of the previous year', () => {
    expect(periodRange('YTD', today)).toEqual({ start: '2025-12-31', end: '2026-10-05' });
  });
  it('1M, 3M, 6M, 1Y, and 5Y open at the matching earlier calendar day', () => {
    expect(periodRange('1M', today)).toEqual({ start: '2026-09-05', end: '2026-10-05' });
    expect(periodRange('3M', today)).toEqual({ start: '2026-07-05', end: '2026-10-05' });
    expect(periodRange('6M', today)).toEqual({ start: '2026-04-05', end: '2026-10-05' });
    expect(periodRange('1Y', today)).toEqual({ start: '2025-10-05', end: '2026-10-05' });
    expect(periodRange('5Y', today)).toEqual({ start: '2021-10-05', end: '2026-10-05' });
  });
  it('YEAR:YYYY covers the full prior calendar year, clamps current year to today, and rejects future/invalid years', () => {
    expect(periodRange('YEAR:2025', today)).toEqual({ start: '2024-12-31', end: '2025-12-31' });
    expect(periodRange('YEAR:2026', today)).toEqual({ start: '2025-12-31', end: '2026-10-05' });
    expect(periodRange('YEAR:2027', today)).toBeUndefined();
    expect(periodRange('YEAR:abcd' as unknown as Period, today)).toBeUndefined();
  });
  it('clamps month-end dates properly across leap and non-leap years', () => {
    expect(periodRange('1M', new Date(2026, 2, 31))).toEqual({ start: '2026-02-28', end: '2026-03-31' });
    expect(periodRange('1M', new Date(2024, 2, 31))).toEqual({ start: '2024-02-29', end: '2024-03-31' });
  });
  it('custom range counts returns from its first day and handles incomplete, invalid, or inverted ranges', () => {
    expect(periodRange('CUSTOM', today, { from: new Date(2026, 0, 1), to: new Date(2026, 2, 31) })).toEqual({
      start: '2025-12-31',
      end: '2026-03-31',
    });
    expect(periodRange('CUSTOM', today, { from: new Date(2026, 2, 10), to: new Date(2026, 2, 10) })).toEqual({
      start: '2026-03-09',
      end: '2026-03-10',
    });
    expect(periodRange('CUSTOM', today)).toBeUndefined();
    expect(periodRange('CUSTOM', today, { from: new Date(2026, 0, 1) })).toBeUndefined();
    expect(periodRange('CUSTOM', today, { to: new Date(2026, 2, 31) })).toBeUndefined();
    expect(periodRange('CUSTOM', today, { from: new Date(2026, 2, 31), to: new Date(2026, 0, 1) })).toBeUndefined();
    expect(periodRange('CUSTOM', today, { from: new Date('invalid'), to: new Date(2026, 2, 31) })).toBeUndefined();
    expect(periodRange('CUSTOM', today, { from: new Date(2026, 0, 1), to: new Date('invalid') })).toBeUndefined();
  });
  it('returns undefined for invalid today or unknown runtime period', () => {
    expect(periodRange('YTD', new Date('invalid'))).toBeUndefined();
    expect(periodRange('BOGUS' as Period, today)).toBeUndefined();
  });
  it('since inception leaves start to the loader', () => {
    expect(periodRange('ALL', today)).toEqual({ start: null, end: '2026-10-05' });
  });
});

describe('availableYears', () => {
  it('returns descending complete prior calendar years back to firstActivityDay, capped at 10 years', () => {
    expect(availableYears('2023-04-10', today)).toEqual([2025, 2024, 2023]);
    expect(availableYears('2010-01-01', today)).toEqual([2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016]);
  });

  it('returns [] when firstActivityDay is missing, invalid, or in/after today year, or today is invalid', () => {
    expect(availableYears(undefined, today)).toEqual([]);
    expect(availableYears('invalid', today)).toEqual([]);
    expect(availableYears('2023-02-30', today)).toEqual([]);
    expect(availableYears('2026-01-01', today)).toEqual([]);
    expect(availableYears('2027-01-01', today)).toEqual([]);
    expect(availableYears('2023-04-10', new Date('invalid'))).toEqual([]);
  });
});
