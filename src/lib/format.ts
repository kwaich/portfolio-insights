import Decimal from 'decimal.js';
import type { PricePoint } from './attribution/types';

const pct = new Intl.NumberFormat(undefined, {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
});

const weightPct = new Intl.NumberFormat(undefined, {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'auto',
});

const priceFmt = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const clampZero = (n: number) => (Math.abs(n) < 0.005 ? 0 : n);

/** `n` is in percent (pp); `empty` when missing or non-finite. Uses typographic minus `'−'`. */
export const fmtPct = (n: number | null | undefined, empty = 'n/a') =>
  n == null || !Number.isFinite(n) ? empty : pct.format(clampZero(n) / 100).replace('-', '−');

/** Percentage without a leading `+` (preserves `−` on negative values) for metrics like weights and volatility (`16.69%`, `100.00%`, `0.00%`). */
export const fmtUnsignedPct = (n: number | null | undefined, empty = 'n/a') =>
  n == null || !Number.isFinite(n) ? empty : weightPct.format(clampZero(n) / 100).replace('-', '−');

export const displayNum = (d: Decimal) => (d.toDecimalPlaces(2).isZero() ? 0 : d.toNumber());

// Colour by the value as shown (2 dp), so a figure that rounds to zero stays uncoloured.
export const signClass = (d: Decimal) => {
  const r = d.toDecimalPlaces(2);
  return r.gt(0) ? 'text-success' : r.lt(0) ? 'text-destructive' : '';
};

/** Muted when the value rounds to zero as displayed; otherwise coloured by sign (when `colored`). */
export const toneClass = (d: Decimal, colored: boolean) => (displayNum(d) === 0 ? 'text-muted-foreground' : colored ? signClass(d) : '');

/** Same for a percentage-point figure; `null` (can't be computed) is muted too. */
export const ppToneClass = (pp: Decimal | null | undefined) => (pp ? toneClass(pp, true) : 'text-muted-foreground');

function rateOnSorted(sorted: PricePoint[], day: string): Decimal | null {
  if (!sorted.length) return null;
  const p = sorted.filter((x) => x.date <= day).at(-1) ?? sorted[0];
  const d = new Decimal(p.value);
  return d.isFinite() && d.gt(0) ? d : null;
}

/**
 * The rate in force on `day`, resolved like the engine's `fillDaily`: the latest observation on or before
 * the day, else the first one (back-fill), so the tooltip matches the figures beside it on weekends and gaps.
 */
export const rateOn = (points: PricePoint[] | undefined, day: string): Decimal | null => {
  if (!points?.length) return null;
  const sorted = [...points].sort((x, y) => x.date.localeCompare(y.date));
  return rateOnSorted(sorted, day);
};

function formatFxMove(from: Decimal | null, to: Decimal | null, currency: string, base: string): string | null {
  if (!from || !to) return null;
  const rate = (d: Decimal) => d.toSignificantDigits(4).toFixed();
  const change = fmtPct(to.div(from).minus(1).times(100).toNumber());
  return `${currency} / ${base}: ${rate(from)} → ${rate(to)} (${change})`;
}

/**
 * The period's exchange-rate move for `currency` (units of `base` per 1 unit), read from the already-loaded
 * series, e.g. `JPY / USD: 0.00675 → 0.00612 (−9.33%)`. `null` when either end's rate is missing.
 */
export function fxMoveLabel(
  fxToBase: Record<string, PricePoint[]>,
  currency: string,
  base: string,
  start: string,
  end: string,
): string | null {
  const pts = fxToBase[currency];
  if (!pts?.length) return null;
  const sorted = [...pts].sort((x, y) => x.date.localeCompare(y.date));
  return formatFxMove(rateOnSorted(sorted, start), rateOnSorted(sorted, end), currency, base);
}

/** Precomputes FX move labels for each currency in `fxToBase`, sorting each series once for memoization. */
export function buildFxMoveMap(fxToBase: Record<string, PricePoint[]>, base: string, start: string, end: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [currency, pts] of Object.entries(fxToBase)) {
    if (!pts?.length) continue;
    const sorted = [...pts].sort((x, y) => x.date.localeCompare(y.date));
    const label = formatFxMove(rateOnSorted(sorted, start), rateOnSorted(sorted, end), currency, base);
    if (label) out[currency] = label;
  }
  return out;
}

/** Formats local-currency price move from `startPrice` to `endPrice`, or `null` when either end is missing/non-positive. */
export function priceMoveLabel(startPrice: Decimal | null, endPrice: Decimal | null, currency: string): string | null {
  if (!startPrice || !endPrice || !startPrice.isFinite() || !endPrice.isFinite() || startPrice.lte(0) || endPrice.lt(0)) {
    return null;
  }
  const change = fmtPct(endPrice.div(startPrice).minus(1).times(100).toNumber());
  return `${currency} ${priceFmt.format(startPrice.toNumber())} → ${priceFmt.format(endPrice.toNumber())} (${change})`;
}

const NICE_STEPS = [1, 2, 2.5, 5, 10];

/** A tight X axis: 0 and the stacked extremes rounded out to the next tick, ~5 ticks, no spare range. */
export function niceAxis(min: number, max: number): { domain: [number, number]; ticks: number[]; decimals: number } {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max) === lo ? lo + 1 : Math.max(0, max);
  const raw = (hi - lo) / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = (NICE_STEPS.find((m) => m * pow >= raw * (1 - 1e-9)) ?? 10) * pow;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const tidy = (n: number) => Number(n.toFixed(10));
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => tidy((first + i) * step));
  let decimals = 4;
  for (let d = 1; d <= 4; d++) {
    if (Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-9) {
      decimals = d;
      break;
    }
  }
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks, decimals };
}
