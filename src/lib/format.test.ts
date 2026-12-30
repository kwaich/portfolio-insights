import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  buildFxMoveMap,
  clampZero,
  displayNum,
  fmtPct,
  fmtUnsignedPct,
  fxMoveLabel,
  niceAxis,
  ppToneClass,
  priceMoveLabel,
  rateOn,
  signClass,
  toneClass,
} from './format';

describe('format helpers', () => {
  it('formats percentages with typographic minus, clamps negative zero, and rejects non-finite values', () => {
    expect(fmtPct(-1.234)).toBe('−1.23%');
    expect(fmtPct(-0.001)).toBe('0.00%');
    expect(fmtPct(null, '–')).toBe('–');
    expect(fmtPct(undefined)).toBe('n/a');
    expect(fmtPct(Number.NaN)).toBe('n/a');
    expect(fmtPct(Number.POSITIVE_INFINITY, '–')).toBe('–');
    expect(fmtPct(Number.NEGATIVE_INFINITY)).toBe('n/a');
    expect(fmtPct(2.5)).toBe('+2.50%');
  });

  it('formats unsigned percentages (weights, volatility) without a leading plus sign', () => {
    expect(fmtUnsignedPct(16.69)).toBe('16.69%');
    expect(fmtUnsignedPct(100)).toBe('100.00%');
    expect(fmtUnsignedPct(0)).toBe('0.00%');
    expect(fmtUnsignedPct(-0.001)).toBe('0.00%');
    expect(fmtUnsignedPct(-5.25)).toBe('−5.25%');
    expect(fmtUnsignedPct(null, '–')).toBe('–');
    expect(fmtUnsignedPct(Number.NaN)).toBe('n/a');
  });

  it('clamps near-zero numbers and converts display numbers', () => {
    expect(clampZero(-0.0049)).toBe(0);
    expect(clampZero(-0.005)).toBe(-0.005);
    expect(displayNum(new Decimal('-0.004'))).toBe(0);
    expect(displayNum(new Decimal('-0.005'))).toBe(-0.005);
  });

  it('computes sign, tone, and ppTone classes based on 2dp display value', () => {
    expect(signClass(new Decimal('1.23'))).toBe('text-success');
    expect(signClass(new Decimal('-0.01'))).toBe('text-destructive');
    expect(signClass(new Decimal('0.004'))).toBe('');

    expect(toneClass(new Decimal('-0.004'), true)).toBe('text-muted-foreground');
    expect(toneClass(new Decimal('1.5'), true)).toBe('text-success');
    expect(toneClass(new Decimal('1.5'), false)).toBe('');

    expect(ppToneClass(null)).toBe('text-muted-foreground');
    expect(ppToneClass(undefined)).toBe('text-muted-foreground');
    expect(ppToneClass(new Decimal('-2.5'))).toBe('text-destructive');
    expect(ppToneClass(new Decimal('0.001'))).toBe('text-muted-foreground');
  });

  it('resolves rates on a day using fill-forward or back-fill and rejects non-positive rates', () => {
    const pts = [
      { date: '2026-01-10', value: 0.00612 },
      { date: '2025-12-31', value: '0.00675' },
    ];
    expect(rateOn(undefined, '2026-01-01')).toBeNull();
    expect(rateOn([], '2026-01-01')).toBeNull();
    expect(rateOn([{ date: '2026-01-01', value: 0 }], '2026-01-01')).toBeNull();
    expect(rateOn(pts, '2025-12-01')?.toFixed()).toBe('0.00675');
    expect(rateOn(pts, '2026-01-05')?.toFixed()).toBe('0.00675');
    expect(rateOn(pts, '2026-01-10')?.toFixed()).toBe('0.00612');
  });

  it('builds memoized FX move map matching fxMoveLabel', () => {
    const fx = {
      JPY: [
        { date: '2026-01-10', value: 0.00612 },
        { date: '2025-12-31', value: 0.00675 },
      ],
      EMPTY: [],
      ZERO: [{ date: '2026-01-01', value: 0 }],
    };
    const map = buildFxMoveMap(fx, 'USD', '2025-12-31', '2026-01-10');
    expect(map.JPY).toBe(fxMoveLabel(fx, 'JPY', 'USD', '2025-12-31', '2026-01-10'));
    expect(map.JPY).toContain('−9.33%');
    expect(map.EMPTY).toBeUndefined();
    expect(map.ZERO).toBeUndefined();
    expect(fxMoveLabel(fx, 'MISSING', 'USD', '2025-12-31', '2026-01-10')).toBeNull();
  });

  it('formats local price moves and returns null when either end is missing', () => {
    expect(priceMoveLabel(new Decimal(100), new Decimal(110), 'USD')).toBe('USD 100.00 → 110.00 (+10.00%)');
    expect(priceMoveLabel(new Decimal(100), new Decimal(90), 'EUR')).toBe('EUR 100.00 → 90.00 (−10.00%)');
    expect(priceMoveLabel(null, new Decimal(110), 'USD')).toBeNull();
    expect(priceMoveLabel(new Decimal(100), null, 'USD')).toBeNull();
    expect(priceMoveLabel(new Decimal(0), new Decimal(10), 'USD')).toBeNull();
    expect(priceMoveLabel(new Decimal(-5), new Decimal(10), 'USD')).toBeNull();
  });

  it('mutes rounded zeros and keeps niceAxis tight', () => {
    expect(toneClass(new Decimal('-0.004'), true)).toBe('text-muted-foreground');
    expect(niceAxis(-0.5, 2.1).ticks[0]).toBeLessThanOrEqual(-0.5);
    expect(niceAxis(0, 0)).toEqual({ domain: [0, 1], ticks: [0, 0.2, 0.4, 0.6, 0.8, 1], decimals: 1 });
    expect(niceAxis(0, 0.0001).decimals).toBe(4);
  });
});
