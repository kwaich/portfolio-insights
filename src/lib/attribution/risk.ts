import { diffDays } from './series';
import type { DailyPoint, PortfolioDailyPoint } from './types';

export const ANNUALIZATION_DAYS = 365;
export const MIN_RISK_DAYS = 5;
export const MIN_VAR_DAYS = 20;

const ANNUALIZATION_FACTOR = Math.sqrt(ANNUALIZATION_DAYS);
const RECOVERY_EPS = 1e-12;

const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export interface RiskGroupInput {
  key: string;
  label: string;
  kind: 'asset' | 'cash' | 'group';
  currency: string;
  averageWeightPct: number | null;
  daily: DailyPoint[];
}

export interface RiskRow {
  key: string;
  label: string;
  kind: 'asset' | 'cash' | 'group';
  currency: string;
  averageWeightPct: number | null;
  /** Euler contribution to annualized portfolio volatility in percentage points; null if obsCount < MIN_RISK_DAYS. */
  volContributionPp: number | null;
  /** Share of portfolio variance/volatility in percent (sums to 100%, can be negative for hedges); null if portfolio vol is 0 or obsCount < MIN_RISK_DAYS. */
  riskSharePct: number | null;
  /** Annualized volatility of this group's portfolio-return contribution series (in pp). */
  standaloneVolPct: number | null;
  /** riskSharePct - averageWeightPct (positive means driving more risk than weight). */
  riskMinusWeightPp: number | null;
}

export interface DrawdownPoint {
  date: string;
  /** Always <= 0, in percent (e.g. -6.2 for -6.2%). */
  drawdownPct: number;
  peakDate: string;
}

export interface CorrelationMatrixData {
  keys: string[];
  labels: string[];
  /** Symmetric N×N matrix; values in [-1, 1], null when either series has zero variance. */
  values: (number | null)[][];
}

export interface RiskReport {
  obsCount: number;
  skippedDays: number;
  hasEnoughData: boolean;
  /** Annualized portfolio volatility in percent (sqrt(365) * sample std of daily returns * 100); null if obsCount < MIN_RISK_DAYS. */
  annualizedVolatilityPct: number | null;
  sumStandaloneVolPct: number | null;
  diversificationRatio: number | null;
  diversificationBenefitPct: number | null;
  rows: RiskRow[];
  correlation: CorrelationMatrixData;
  drawdownSeries: DrawdownPoint[];
  maxDrawdownPct: number;
  maxDrawdownPeakDate: string | null;
  maxDrawdownTroughDate: string | null;
  maxDrawdownRecoveryDate: string | null;
  /** Calendar days from max-drawdown peak to recovery (or to `end` if unrecovered); 0 when flat. */
  maxDrawdownDurationDays: number;
  longestUnderwaterDays: number;
  currentDrawdownPct: number;
  currentDrawdownDays: number;
  /** Historical 95% daily VaR in percent (<= 0 typically); null when obsCount < MIN_VAR_DAYS. */
  var95Pct: number | null;
  /** Historical 95% daily CVaR / Expected Shortfall in percent; null when obsCount < MIN_VAR_DAYS. */
  cvar95Pct: number | null;
}

function centerSeries(values: number[]): number[] {
  const m = values.length;
  const first = values[0];
  if (values.every((v) => v === first)) {
    return new Array<number>(m).fill(0);
  }
  let total = 0;
  for (let i = 0; i < m; i++) total += values[i];
  const mean = total / m;
  const centered = new Array<number>(m);
  for (let i = 0; i < m; i++) centered[i] = values[i] - mean;
  return centered;
}

function sampleCovariance(centeredA: number[], centeredB: number[]): number {
  const m = centeredA.length;
  let sumProd = 0;
  for (let i = 0; i < m; i++) sumProd += centeredA[i] * centeredB[i];
  return sumProd / (m - 1);
}

function emptyCorrelation(groups: RiskGroupInput[]): CorrelationMatrixData {
  const n = groups.length;
  return {
    keys: groups.map((g) => g.key),
    labels: groups.map((g) => g.label),
    values: Array.from({ length: n }, () => Array<number | null>(n).fill(null)),
  };
}

function computeVarAndCvar(portfolioReturns: number[]): { var95Pct: number | null; cvar95Pct: number | null } {
  const obsCount = portfolioReturns.length;
  if (obsCount < MIN_VAR_DAYS) {
    return { var95Pct: null, cvar95Pct: null };
  }
  const sorted = [...portfolioReturns].sort((a, b) => a - b);
  const cutoffCount = Math.max(1, Math.floor(obsCount * 0.05));
  let tailSum = 0;
  for (let i = 0; i < cutoffCount; i++) tailSum += sorted[i];
  return {
    var95Pct: normalizeZero(sorted[cutoffCount - 1] * 100),
    cvar95Pct: normalizeZero((tailSum / cutoffCount) * 100),
  };
}

export function computeRiskReport(params: { portfolioDaily: PortfolioDailyPoint[]; groups: RiskGroupInput[] }): RiskReport {
  const { portfolioDaily, groups } = params;
  const numGroups = groups.length;

  const portfolioReturns: number[] = [];
  const groupReturns: number[][] = Array.from({ length: numGroups }, () => []);
  let skippedDays = 0;

  const drawdownSeries: DrawdownPoint[] = [];
  let wealth = 1;
  let peak = 1;
  let peakDate = portfolioDaily[0]?.date ?? '';
  let maxDrawdownPct = 0;
  let maxDrawdownPeakDate: string | null = null;
  let maxDrawdownTroughDate: string | null = null;
  let maxDrawdownRecoveryDate: string | null = null;
  let inMaxDdEpisode = false;
  let underwaterStart: string | null = null;
  let longestUnderwaterDays = 0;

  if (portfolioDaily.length > 0) {
    drawdownSeries.push({ date: portfolioDaily[0].date, drawdownPct: 0, peakDate });
  }

  for (let i = 1; i < portfolioDaily.length; i++) {
    const prevPort = portfolioDaily[i - 1];
    const currPort = portfolioDaily[i];
    const date = currPort.date;

    if (prevPort.value.lte(0)) {
      skippedDays += 1;
      if (portfolioReturns.length === 0) {
        peakDate = date;
      }
      const dd = normalizeZero(clamp((wealth / peak - 1) * 100, -100, 0));
      drawdownSeries.push({ date, drawdownPct: dd, peakDate });
      continue;
    }

    const rPort = currPort.gain.minus(prevPort.gain).div(prevPort.value).toNumber();
    portfolioReturns.push(rPort);

    for (let gi = 0; gi < numGroups; gi++) {
      const prevG = groups[gi].daily[i - 1];
      const currG = groups[gi].daily[i];
      const contrib = prevG && currG ? currG.gain.minus(prevG.gain).div(prevPort.value).toNumber() : 0;
      groupReturns[gi].push(contrib);
    }

    wealth = Math.max(0, wealth * (1 + rPort));
    if (wealth >= peak * (1 - RECOVERY_EPS)) {
      if (underwaterStart !== null) {
        const duration = diffDays(underwaterStart, date);
        if (duration > longestUnderwaterDays) longestUnderwaterDays = duration;
        if (inMaxDdEpisode) {
          maxDrawdownRecoveryDate = date;
          inMaxDdEpisode = false;
        }
        underwaterStart = null;
      }
      if (wealth > peak) {
        peak = wealth;
      } else {
        wealth = peak;
      }
      peakDate = date;
    } else if (underwaterStart === null) {
      underwaterStart = peakDate;
    }

    const dd = normalizeZero(clamp((wealth / peak - 1) * 100, -100, 0));
    drawdownSeries.push({ date, drawdownPct: dd, peakDate });

    if (dd < maxDrawdownPct) {
      maxDrawdownPct = dd;
      maxDrawdownPeakDate = peakDate;
      maxDrawdownTroughDate = date;
      maxDrawdownRecoveryDate = null;
      inMaxDdEpisode = true;
    }
  }

  let currentDrawdownPct = 0;
  let currentDrawdownDays = 0;
  let maxDrawdownDurationDays = 0;

  if (portfolioDaily.length > 0) {
    const lastDate = portfolioDaily[portfolioDaily.length - 1].date;
    currentDrawdownPct = drawdownSeries[drawdownSeries.length - 1].drawdownPct;
    if (underwaterStart !== null) {
      currentDrawdownDays = diffDays(underwaterStart, lastDate);
      if (currentDrawdownDays > longestUnderwaterDays) longestUnderwaterDays = currentDrawdownDays;
    }
    if (maxDrawdownPct < 0 && maxDrawdownPeakDate !== null) {
      maxDrawdownDurationDays = diffDays(maxDrawdownPeakDate, maxDrawdownRecoveryDate ?? lastDate);
    }
  }

  const obsCount = portfolioReturns.length;
  const hasEnoughData = obsCount >= MIN_RISK_DAYS;
  const { var95Pct, cvar95Pct } = computeVarAndCvar(portfolioReturns);

  if (!hasEnoughData) {
    return {
      obsCount,
      skippedDays,
      hasEnoughData: false,
      annualizedVolatilityPct: null,
      sumStandaloneVolPct: null,
      diversificationRatio: null,
      diversificationBenefitPct: null,
      rows: groups.map((g) => ({
        key: g.key,
        label: g.label,
        kind: g.kind,
        currency: g.currency,
        averageWeightPct: g.averageWeightPct,
        volContributionPp: null,
        riskSharePct: null,
        standaloneVolPct: null,
        riskMinusWeightPp: null,
      })),
      correlation: emptyCorrelation(groups),
      drawdownSeries,
      maxDrawdownPct,
      maxDrawdownPeakDate,
      maxDrawdownTroughDate,
      maxDrawdownRecoveryDate,
      maxDrawdownDurationDays,
      longestUnderwaterDays,
      currentDrawdownPct,
      currentDrawdownDays,
      var95Pct,
      cvar95Pct,
    };
  }

  const centeredP = centerSeries(portfolioReturns);
  const varP = sampleCovariance(centeredP, centeredP);
  const sdP = varP > 0 ? Math.sqrt(varP) : 0;
  const annualizedVolatilityPct = normalizeZero(sdP * ANNUALIZATION_FACTOR * 100);

  const centeredGroups = groupReturns.map(centerSeries);
  const sdGroups = centeredGroups.map((cg) => {
    const v = sampleCovariance(cg, cg);
    return v > 0 ? Math.sqrt(v) : 0;
  });

  let sumStandaloneVolPct = 0;
  const rows: RiskRow[] = groups.map((g, gi) => {
    const standaloneVolPct = normalizeZero(sdGroups[gi] * ANNUALIZATION_FACTOR * 100);
    sumStandaloneVolPct += standaloneVolPct;

    let volContributionPp = 0;
    let riskSharePct: number | null = null;
    if (sdP > 0) {
      const covWithPort = sampleCovariance(centeredGroups[gi], centeredP);
      volContributionPp = normalizeZero((covWithPort / sdP) * ANNUALIZATION_FACTOR * 100);
      riskSharePct = normalizeZero((covWithPort / varP) * 100);
    }

    const riskMinusWeightPp = riskSharePct != null && g.averageWeightPct != null ? normalizeZero(riskSharePct - g.averageWeightPct) : null;

    return {
      key: g.key,
      label: g.label,
      kind: g.kind,
      currency: g.currency,
      averageWeightPct: g.averageWeightPct,
      volContributionPp,
      riskSharePct,
      standaloneVolPct,
      riskMinusWeightPp,
    };
  });

  sumStandaloneVolPct = normalizeZero(sumStandaloneVolPct);
  const diversificationRatio =
    annualizedVolatilityPct > 0 && sumStandaloneVolPct > 0 ? normalizeZero(sumStandaloneVolPct / annualizedVolatilityPct) : null;
  const diversificationBenefitPct =
    annualizedVolatilityPct > 0 && sumStandaloneVolPct > 0
      ? normalizeZero((1 - annualizedVolatilityPct / sumStandaloneVolPct) * 100)
      : null;

  const corrValues: (number | null)[][] = Array.from({ length: numGroups }, () => Array<number | null>(numGroups).fill(null));
  for (let i = 0; i < numGroups; i++) {
    for (let j = i; j < numGroups; j++) {
      let val: number | null;
      if (sdGroups[i] === 0 || sdGroups[j] === 0) {
        val = null;
      } else if (i === j) {
        val = 1;
      } else {
        const cov = sampleCovariance(centeredGroups[i], centeredGroups[j]);
        val = normalizeZero(clamp(cov / (sdGroups[i] * sdGroups[j]), -1, 1));
      }
      corrValues[i][j] = val;
      corrValues[j][i] = val;
    }
  }

  return {
    obsCount,
    skippedDays,
    hasEnoughData: true,
    annualizedVolatilityPct,
    sumStandaloneVolPct,
    diversificationRatio,
    diversificationBenefitPct,
    rows,
    correlation: {
      keys: groups.map((g) => g.key),
      labels: groups.map((g) => g.label),
      values: corrValues,
    },
    drawdownSeries,
    maxDrawdownPct,
    maxDrawdownPeakDate,
    maxDrawdownTroughDate,
    maxDrawdownRecoveryDate,
    maxDrawdownDurationDays,
    longestUnderwaterDays,
    currentDrawdownPct,
    currentDrawdownDays,
    var95Pct,
    cvar95Pct,
  };
}
