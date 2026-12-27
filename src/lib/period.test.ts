import { describe, expect, it } from 'vitest';
import { isPeriod, periodRange, type Period } from './period';

const today = new Date(2026, 9, 5); // 5 Oct 2026, local time

describe('isPeriod', () => {
  it('accepts valid period strings and rejects invalid values', () => {
    for (const p of ['1M', '3M', 'YTD', '1Y', 'ALL', 'CUSTOM']) {
      expect(isPeriod(p)).toBe(true);
    }
    expect(isPeriod('2Y')).toBe(false);
    expect(isPeriod('')).toBe(false);
    expect(isPeriod(null)).toBe(false);
    expect(isPeriod(123)).toBe(false);
  });
});

describe('periodRange', () => {
  it('YTD opens on the last day of the previous year', () => {
    expect(periodRange('YTD', today)).toEqual({ start: '2025-12-31', end: '2026-10-05' });
  });
  it('1M, 3M, and 1Y open at the matching earlier calendar day', () => {
    expect(periodRange('1M', today)).toEqual({ start: '2026-09-05', end: '2026-10-05' });
    expect(periodRange('3M', today)).toEqual({ start: '2026-07-05', end: '2026-10-05' });
    expect(periodRange('1Y', today)).toEqual({ start: '2025-10-05', end: '2026-10-05' });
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
