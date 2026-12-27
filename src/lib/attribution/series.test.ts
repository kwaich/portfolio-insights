import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, diffDays, fillDaily } from './series';

describe('date helpers', () => {
  it('computes diffDays and addDays across leap days and year boundaries', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2024-02-29', 1)).toBe('2024-03-01');
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');

    expect(diffDays('2024-02-28', '2024-03-01')).toBe(2);
    expect(diffDays('2026-01-05', '2026-01-02')).toBe(-3);
    expect(diffDays('2026-01-01', '2026-01-01')).toBe(0);
  });

  it('builds inclusive daysBetween ranges', () => {
    expect(daysBetween('2026-01-01', '2026-01-03')).toEqual(['2026-01-01', '2026-01-02', '2026-01-03']);
    expect(daysBetween('2026-01-05', '2026-01-05')).toEqual(['2026-01-05']);
    expect(daysBetween('2026-01-06', '2026-01-05')).toEqual([]);
  });
});

describe('fillDaily', () => {
  it('returns null when there are no observations or no days', () => {
    expect(fillDaily([], daysBetween('2026-01-01', '2026-01-05'))).toBeNull();
    expect(fillDaily([{ date: '2026-01-01', value: 10 }], [])).toBeNull();
  });

  it('sorts unsorted points, backfills before first observation, and ignores points after end', () => {
    const days = daysBetween('2026-01-01', '2026-01-05');
    const r = fillDaily(
      [
        { date: '2026-01-10', value: 99 },
        { date: '2026-01-04', value: 4 },
        { date: '2026-01-02', value: 2 },
      ],
      days,
    )!;
    expect(r.values.map((v) => v.toNumber())).toEqual([2, 2, 2, 4, 4]);
    expect(r.gaps).toEqual([]);
  });

  it('does not flag a 5-day stretch as a gap, but flags a 6-day stretch', () => {
    const days = daysBetween('2026-01-01', '2026-01-15');
    const r = fillDaily(
      [
        { date: '2026-01-01', value: 10 },
        { date: '2026-01-06', value: 11 }, // 5 days: ok
        { date: '2026-01-12', value: 12 }, // 6 days: gap
        { date: '2026-01-15', value: 13 },
      ],
      days,
    )!;
    expect(r.gaps).toEqual([{ from: '2026-01-06', to: '2026-01-12', days: 6 }]);
  });

  it('flags run-up gaps before the first observation, mid-period gaps, and trailing stale gaps', () => {
    const days = daysBetween('2026-01-01', '2026-01-25');
    const r = fillDaily(
      [
        { date: '2026-01-08', value: 1 }, // 7-day run-up gap
        { date: '2026-01-15', value: 2 }, // 7-day mid-period gap
      ],
      days,
    )!;
    expect(r.gaps).toEqual([
      { from: '2026-01-01', to: '2026-01-08', days: 7 },
      { from: '2026-01-08', to: '2026-01-15', days: 7 },
      { from: '2026-01-15', to: '2026-01-25', days: 10 },
    ]);
  });

  it('uses the latest observation on or before start as the opening anchor', () => {
    const days = daysBetween('2026-01-10', '2026-01-13');
    const r = fillDaily(
      [
        { date: '2026-01-01', value: 5 },
        { date: '2026-01-04', value: 7 }, // 6 days before start -> gap to end (9 days)
      ],
      days,
    )!;
    expect(r.values.map((v) => v.toNumber())).toEqual([7, 7, 7, 7]);
    expect(r.gaps).toEqual([{ from: '2026-01-04', to: '2026-01-13', days: 9 }]);
  });
});
