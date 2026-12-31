import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { addDays } from './series';
import type { DailyPoint, PortfolioDailyPoint } from './types';
import { ANNUALIZATION_DAYS, computeRiskReport, MIN_RISK_DAYS, MIN_VAR_DAYS, type RiskGroupInput } from './risk';

const START_DATE = '2026-01-01';

/**
 * Builds synthetic cumulative daily series from per-day group gain deltas (in currency units).
 * `startValues` sets the opening value on day 0 for each group; portfolio value stays at
 * `startTotal + cumulativeGain` unless overridden by `portfolioValues`.
 */
function buildFixture(params: {
  groups: {
    key: string;
    label: string;
    kind: 'asset' | 'cash' | 'group';
    currency?: string;
    averageWeightPct?: number | null;
    dailyGains: number[];
    startValue?: number;
  }[];
  portfolioValues?: number[];
  startDate?: string;
}): { portfolioDaily: PortfolioDailyPoint[]; groups: RiskGroupInput[] } {
  const startDate = params.startDate ?? START_DATE;
  const days = params.groups[0]?.dailyGains.length ?? 0;

  const groupCumGains = params.groups.map(() => new Decimal(0));
  const groupDaily: DailyPoint[][] = params.groups.map((g, gi) => {
    const startVal = new Decimal(g.startValue ?? 0);
    return [
      {
        date: startDate,
        priceEffect: new Decimal(0),
        fxEffect: new Decimal(0),
        income: new Decimal(0),
        gain: groupCumGains[gi],
        value: startVal,
      },
    ];
  });

  const initialPortfolioValue = params.portfolioValues
    ? new Decimal(params.portfolioValues[0])
    : params.groups.reduce((acc, g) => acc.plus(g.startValue ?? 0), new Decimal(0));

  const portfolioDaily: PortfolioDailyPoint[] = [
    {
      date: startDate,
      priceEffect: new Decimal(0),
      fxEffect: new Decimal(0),
      income: new Decimal(0),
      gain: new Decimal(0),
      value: initialPortfolioValue,
      externalFlows: new Decimal(0),
    },
  ];

  let cumPortGain = new Decimal(0);
  for (let d = 0; d < days; d++) {
    const date = addDays(startDate, d + 1);
    let dayGain = new Decimal(0);
    for (let gi = 0; gi < params.groups.length; gi++) {
      const g = params.groups[gi];
      const delta = new Decimal(g.dailyGains[d]);
      groupCumGains[gi] = groupCumGains[gi].plus(delta);
      dayGain = dayGain.plus(delta);
      const val = new Decimal(g.startValue ?? 0).plus(groupCumGains[gi]);
      groupDaily[gi].push({
        date,
        priceEffect: groupCumGains[gi],
        fxEffect: new Decimal(0),
        income: new Decimal(0),
        gain: groupCumGains[gi],
        value: val,
      });
    }
    cumPortGain = cumPortGain.plus(dayGain);
    const portVal = params.portfolioValues ? new Decimal(params.portfolioValues[d + 1]) : initialPortfolioValue.plus(cumPortGain);
    portfolioDaily.push({
      date,
      priceEffect: cumPortGain,
      fxEffect: new Decimal(0),
      income: new Decimal(0),
      gain: cumPortGain,
      value: portVal,
      externalFlows: new Decimal(0),
    });
  }

  const groups: RiskGroupInput[] = params.groups.map((g, gi) => ({
    key: g.key,
    label: g.label,
    kind: g.kind,
    currency: g.currency ?? 'USD',
    averageWeightPct: g.averageWeightPct === undefined ? null : g.averageWeightPct,
    daily: groupDaily[gi],
  }));

  return { portfolioDaily, groups };
}

/** Builds a constant-base portfolio series from exact daily fractional returns (e.g. -0.05 = -5%). */
function buildFromReturns(returns: number[], startValue = 100): { portfolioDaily: PortfolioDailyPoint[]; groups: RiskGroupInput[] } {
  const dailyGains: number[] = [];
  const portfolioValues: number[] = [startValue];
  for (const r of returns) {
    dailyGains.push(startValue * r);
    // Keep start-of-day value pinned to `startValue` so each r_p = dailyGain / startValue exactly.
    portfolioValues.push(startValue);
  }
  return buildFixture({
    groups: [{ key: 'asset:A', label: 'Asset A', kind: 'asset', averageWeightPct: 100, startValue, dailyGains }],
    portfolioValues,
  });
}

describe('computeRiskReport', () => {
  it('computes Euler risk attribution summing exactly to portfolio volatility and 100% risk share', () => {
    const fixture = buildFixture({
      groups: [
        {
          key: 'asset:A',
          label: 'Equity A',
          kind: 'asset',
          averageWeightPct: 60,
          startValue: 60,
          dailyGains: [2.0, -1.5, 1.8, -0.5, 2.2, -1.2, 1.5, -2.0, 0.9, 1.1],
        },
        {
          key: 'asset:B',
          label: 'Equity B',
          kind: 'asset',
          averageWeightPct: 40,
          startValue: 40,
          dailyGains: [0.5, -0.8, 1.2, 0.7, -0.4, -0.9, 0.6, -0.3, 1.0, -0.5],
        },
      ],
    });

    const report = computeRiskReport(fixture);

    expect(report.obsCount).toBe(10);
    expect(report.skippedDays).toBe(0);
    expect(report.hasEnoughData).toBe(true);
    expect(report.annualizedVolatilityPct).not.toBeNull();
    expect(report.sumStandaloneVolPct).not.toBeNull();
    expect(report.diversificationRatio).toBeGreaterThan(1);
    expect(report.diversificationBenefitPct).toBeGreaterThan(0);

    const volSum = report.rows.reduce((acc, r) => acc + (r.volContributionPp ?? 0), 0);
    const shareSum = report.rows.reduce((acc, r) => acc + (r.riskSharePct ?? 0), 0);

    expect(volSum).toBeCloseTo(report.annualizedVolatilityPct!, 9);
    expect(shareSum).toBeCloseTo(100, 9);
    expect(report.rows[0].riskMinusWeightPp).toBeCloseTo(report.rows[0].riskSharePct! - 60, 9);
    expect(report.rows[1].riskMinusWeightPp).toBeCloseTo(report.rows[1].riskSharePct! - 40, 9);

    // Correlation matrix is symmetric with 1 on diagonal and strictly between -1 and 1 off-diagonal.
    expect(report.correlation.keys).toEqual(['asset:A', 'asset:B']);
    expect(report.correlation.labels).toEqual(['Equity A', 'Equity B']);
    expect(report.correlation.values[0][0]).toBe(1);
    expect(report.correlation.values[1][1]).toBe(1);
    expect(report.correlation.values[0][1]).toBe(report.correlation.values[1][0]);
    expect(report.correlation.values[0][1]!).toBeGreaterThan(-1);
    expect(report.correlation.values[0][1]!).toBeLessThan(1);

    // Sanity check diversification formulas agree.
    expect(report.diversificationRatio).toBeCloseTo(report.sumStandaloneVolPct! / report.annualizedVolatilityPct!, 9);
    expect(report.diversificationBenefitPct).toBeCloseTo((1 - report.annualizedVolatilityPct! / report.sumStandaloneVolPct!) * 100, 9);
  });

  it('assigns negative riskSharePct and negative volContributionPp to an offsetting hedge', () => {
    const fixture = buildFixture({
      groups: [
        {
          key: 'asset:A',
          label: 'Asset A',
          kind: 'asset',
          averageWeightPct: 70,
          startValue: 70,
          dailyGains: [2, -3, 1, -2, 4, -1],
        },
        {
          key: 'asset:H',
          label: 'Hedge B',
          kind: 'asset',
          averageWeightPct: 30,
          startValue: 30,
          dailyGains: [-1, 1.5, -0.5, 1, -2, 0.5],
        },
      ],
    });

    const report = computeRiskReport(fixture);
    const [assetA, hedgeB] = report.rows;

    expect(assetA.riskSharePct!).toBeGreaterThan(100);
    expect(hedgeB.riskSharePct!).toBeLessThan(0);
    expect(hedgeB.volContributionPp!).toBeLessThan(0);
    expect(report.correlation.values[0][1]).toBeCloseTo(-1, 9);
    expect(report.correlation.values[1][0]).toBeCloseTo(-1, 9);
    expect(assetA.riskSharePct! + hedgeB.riskSharePct!).toBeCloseTo(100, 9);
    expect(assetA.volContributionPp! + hedgeB.volContributionPp!).toBeCloseTo(report.annualizedVolatilityPct!, 9);
    expect(report.diversificationRatio!).toBeGreaterThan(1);
  });

  it('handles constant zero-variance lines (base cash) with zero risk share and null correlations', () => {
    const fixture = buildFixture({
      groups: [
        {
          key: 'asset:EQ',
          label: 'Equity',
          kind: 'asset',
          averageWeightPct: 80,
          startValue: 80,
          dailyGains: [2, -1, 3, -2, 1, -1.5],
        },
        {
          key: 'cash:USD',
          label: 'USD Cash',
          kind: 'cash',
          averageWeightPct: 20,
          startValue: 20,
          dailyGains: [0, 0, 0, 0, 0, 0],
        },
      ],
    });

    const report = computeRiskReport(fixture);
    const [equity, cash] = report.rows;

    expect(cash.volContributionPp).toBe(0);
    expect(cash.riskSharePct).toBe(0);
    expect(cash.standaloneVolPct).toBe(0);
    expect(cash.riskMinusWeightPp).toBe(-20);

    expect(equity.riskSharePct).toBeCloseTo(100, 9);
    expect(equity.volContributionPp).toBeCloseTo(report.annualizedVolatilityPct!, 9);

    expect(report.correlation.values[0][0]).toBe(1);
    expect(report.correlation.values[0][1]).toBeNull();
    expect(report.correlation.values[1][0]).toBeNull();
    expect(report.correlation.values[1][1]).toBeNull();
    expect(report.diversificationRatio).toBeCloseTo(1, 9);
    expect(report.diversificationBenefitPct).toBeCloseTo(0, 9);
  });

  it('returns null risk shares and zero drawdown for a flat zero-volatility portfolio', () => {
    const fixture = buildFixture({
      groups: [
        {
          key: 'cash:USD',
          label: 'USD Cash',
          kind: 'cash',
          averageWeightPct: 100,
          startValue: 100,
          dailyGains: [0, 0, 0, 0, 0, 0],
        },
      ],
    });

    const report = computeRiskReport(fixture);

    expect(report.obsCount).toBe(6);
    expect(report.hasEnoughData).toBe(true);
    expect(report.annualizedVolatilityPct).toBe(0);
    expect(report.sumStandaloneVolPct).toBe(0);
    expect(report.diversificationRatio).toBeNull();
    expect(report.diversificationBenefitPct).toBeNull();
    expect(report.rows[0].volContributionPp).toBe(0);
    expect(report.rows[0].riskSharePct).toBeNull();
    expect(report.rows[0].standaloneVolPct).toBe(0);
    expect(report.rows[0].riskMinusWeightPp).toBeNull();
    expect(report.maxDrawdownPct).toBe(0);
    expect(report.maxDrawdownPeakDate).toBeNull();
    expect(report.maxDrawdownTroughDate).toBeNull();
    expect(report.maxDrawdownRecoveryDate).toBeNull();
    expect(report.maxDrawdownDurationDays).toBe(0);
    expect(report.longestUnderwaterDays).toBe(0);
    expect(report.currentDrawdownPct).toBe(0);
    expect(report.currentDrawdownDays).toBe(0);
    expect(report.correlation.values).toEqual([[null]]);
  });

  it('skips days with non-positive start-of-day portfolio value and holds wealth index flat', () => {
    // Indices 0,1,2 have value=0 (so transitions 0->1, 1->2, 2->3 are skipped = 3 skipped days).
    // Indices 3..9 have value > 0 (6 valid return transitions).
    const fixture = buildFixture({
      groups: [
        {
          key: 'asset:A',
          label: 'Asset A',
          kind: 'asset',
          averageWeightPct: null,
          startValue: 0,
          dailyGains: [0, 0, 0, 2, -1, 3, -2, 1, 2],
        },
      ],
      portfolioValues: [0, 0, 0, 100, 102, 101, 104, 102, 103, 105],
    });

    const report = computeRiskReport(fixture);

    expect(report.skippedDays).toBe(3);
    expect(report.obsCount).toBe(6);
    expect(report.hasEnoughData).toBe(true);
    expect(Number.isFinite(report.annualizedVolatilityPct!)).toBe(true);
    expect(report.rows[0].riskMinusWeightPp).toBeNull();
    expect(report.drawdownSeries.slice(0, 4).map((p) => p.drawdownPct)).toEqual([0, 0, 0, 0]);
    expect(report.drawdownSeries.every((p) => Number.isFinite(p.drawdownPct))).toBe(true);
  });

  it('does not inflate drawdown peak date or duration across leading zero-value days', () => {
    // Days 0..2 (Jan 1..3) have value=0; day 3 (Jan 4) opens invested at 100; day 4 (Jan 5) posts a -5% loss.
    const fixture = buildFixture({
      groups: [
        {
          key: 'asset:A',
          label: 'Asset A',
          kind: 'asset',
          averageWeightPct: null,
          startValue: 0,
          dailyGains: [0, 0, 0, -5, 0, 0, 0, 0],
        },
      ],
      portfolioValues: [0, 0, 0, 100, 95, 95, 95, 95, 95],
    });

    const report = computeRiskReport(fixture);

    expect(report.skippedDays).toBe(3);
    expect(report.obsCount).toBe(5);
    expect(report.maxDrawdownPct).toBeCloseTo(-5, 9);
    expect(report.maxDrawdownPeakDate).toBe('2026-01-04');
    expect(report.maxDrawdownTroughDate).toBe('2026-01-05');
    expect(report.maxDrawdownRecoveryDate).toBeNull();
    expect(report.maxDrawdownDurationDays).toBe(5);
    expect(report.currentDrawdownDays).toBe(5);
    expect(report.longestUnderwaterDays).toBe(5);
  });

  it('treats constant non-zero daily returns as exact zero volatility without IEEE-754 noise', () => {
    // All-constant portfolio compounding at +0.1% daily for 10 days (pure Decimal to avoid float round-tripping in fixture).
    const startVal = new Decimal(100);
    const rate = new Decimal('0.001');
    let value = startVal;
    let cumGain = new Decimal(0);
    const allConstPortfolio: PortfolioDailyPoint[] = [
      {
        date: START_DATE,
        priceEffect: new Decimal(0),
        fxEffect: new Decimal(0),
        income: new Decimal(0),
        gain: new Decimal(0),
        value: startVal,
        externalFlows: new Decimal(0),
      },
    ];
    const allConstGroupDaily: DailyPoint[] = [
      {
        date: START_DATE,
        priceEffect: new Decimal(0),
        fxEffect: new Decimal(0),
        income: new Decimal(0),
        gain: new Decimal(0),
        value: startVal,
      },
    ];
    for (let i = 0; i < 10; i++) {
      const date = addDays(START_DATE, i + 1);
      const gain = value.times(rate);
      cumGain = cumGain.plus(gain);
      value = value.plus(gain);
      allConstPortfolio.push({
        date,
        priceEffect: cumGain,
        fxEffect: new Decimal(0),
        income: new Decimal(0),
        gain: cumGain,
        value,
        externalFlows: new Decimal(0),
      });
      allConstGroupDaily.push({
        date,
        priceEffect: cumGain,
        fxEffect: new Decimal(0),
        income: new Decimal(0),
        gain: cumGain,
        value,
      });
    }
    const allConstReport = computeRiskReport({
      portfolioDaily: allConstPortfolio,
      groups: [
        {
          key: 'bond:FLAT',
          label: 'Constant Yield',
          kind: 'asset',
          currency: 'USD',
          averageWeightPct: 100,
          daily: allConstGroupDaily,
        },
      ],
    });

    expect(allConstReport.obsCount).toBe(10);
    expect(allConstReport.annualizedVolatilityPct).toBe(0);
    expect(allConstReport.sumStandaloneVolPct).toBe(0);
    expect(allConstReport.diversificationRatio).toBeNull();
    expect(allConstReport.diversificationBenefitPct).toBeNull();
    expect(allConstReport.rows[0].standaloneVolPct).toBe(0);
    expect(allConstReport.rows[0].volContributionPp).toBe(0);
    expect(allConstReport.rows[0].riskSharePct).toBeNull();
    expect(allConstReport.rows[0].riskMinusWeightPp).toBeNull();
    expect(allConstReport.correlation.values).toEqual([[null]]);

    // Single constant non-zero contribution line (+0.1% of start-of-day portfolio value) inside a volatile portfolio.
    const eqGains = [2, -1.5, 1.8, -0.5, 2.2, -1.2, 1.5, -2, 0.9, 1.1];
    const mixedPortValues = new Array<number>(11).fill(100);
    const constLineGains = new Array<number>(10).fill(0.1);
    const mixedReport = computeRiskReport(
      buildFixture({
        groups: [
          {
            key: 'asset:EQ',
            label: 'Equity',
            kind: 'asset',
            averageWeightPct: 70,
            startValue: 70,
            dailyGains: eqGains,
          },
          {
            key: 'asset:CONST',
            label: 'Constant Line',
            kind: 'asset',
            averageWeightPct: 30,
            startValue: 30,
            dailyGains: constLineGains,
          },
        ],
        portfolioValues: mixedPortValues,
      }),
    );

    const [eqRow, constRow] = mixedReport.rows;
    expect(constRow.standaloneVolPct).toBe(0);
    expect(constRow.volContributionPp).toBe(0);
    expect(constRow.riskSharePct).toBe(0);
    expect(eqRow.riskSharePct).toBeCloseTo(100, 9);
    expect(mixedReport.correlation.values[0][0]).toBe(1);
    expect(mixedReport.correlation.values[0][1]).toBeNull();
    expect(mixedReport.correlation.values[1][0]).toBeNull();
    expect(mixedReport.correlation.values[1][1]).toBeNull();
  });

  it('clamps wealth index at zero on a total-wipeout return (r <= -1)', () => {
    // Day 1 drops -120% (-120 on value 100), subsequent days try to move +50% and -20%.
    const fixture = buildFixture({
      groups: [
        {
          key: 'asset:A',
          label: 'Asset A',
          kind: 'asset',
          averageWeightPct: 100,
          startValue: 100,
          dailyGains: [-120, 50, -20, 10, 5],
        },
      ],
      portfolioValues: [100, 100, 100, 100, 100, 100],
    });

    const report = computeRiskReport(fixture);

    expect(report.maxDrawdownPct).toBe(-100);
    expect(report.currentDrawdownPct).toBe(-100);
    expect(report.maxDrawdownRecoveryDate).toBeNull();
    expect(report.drawdownSeries.every((p) => p.drawdownPct >= -100 && p.drawdownPct <= 0)).toBe(true);
    expect(report.drawdownSeries.slice(1).every((p) => p.drawdownPct === -100)).toBe(true);
  });

  it('tracks drawdown peak, trough, recovery date, and longest underwater streak accurately', () => {
    // Unrecovered max drawdown scenario:
    // Day 0 (Jan 1): W = 1.00 (peak Jan 1)
    // Day 1 (Jan 2): -5%  -> W = 0.95
    // Day 2 (Jan 3): +1%  -> W = 0.9595
    // Day 3 (Jan 4): +1%  -> W = 0.9691
    // Day 4 (Jan 5): +1%  -> W = 0.9788
    // Day 5 (Jan 6): +3%  -> W = 1.0081 (recovered from Jan 1 -> 5 days!)
    // Day 6 (Jan 7): -10% -> W = 0.9073 (max dd episode starts at peak Jan 6)
    // Day 7 (Jan 8): -5%  -> W = 0.8620 (trough Jan 8)
    // Day 8 (Jan 9): +2%  -> W = 0.8792 (still unrecovered at end Jan 9 -> 3 days from Jan 6)
    const unrecovered = buildFromReturns([-0.05, 0.01, 0.01, 0.01, 0.03, -0.1, -0.05, 0.02]);
    const r1 = computeRiskReport(unrecovered);

    const expectedMaxDd = (0.9 * 0.95 - 1) * 100; // -14.5%
    expect(r1.maxDrawdownPct).toBeCloseTo(expectedMaxDd, 9);
    expect(r1.maxDrawdownPeakDate).toBe('2026-01-06');
    expect(r1.maxDrawdownTroughDate).toBe('2026-01-08');
    expect(r1.maxDrawdownRecoveryDate).toBeNull();
    expect(r1.maxDrawdownDurationDays).toBe(3);
    expect(r1.longestUnderwaterDays).toBe(5); // shallow recovered episode lasted 5 days
    expect(r1.currentDrawdownPct).toBeCloseTo((0.9 * 0.95 * 1.02 - 1) * 100, 9);
    expect(r1.currentDrawdownDays).toBe(3);

    // Recovered max drawdown scenario:
    // Day 0 (Jan 1): W = 1.00
    // Day 1 (Jan 2): -10% -> W = 0.90 (trough)
    // Day 2 (Jan 3): +5%  -> W = 0.945
    // Day 3 (Jan 4): +10% -> W = 1.0395 (recovered Jan 4 -> 3 days)
    // Day 4 (Jan 5): +0%  -> W = 1.0395 (flat at peak)
    const recovered = buildFromReturns([-0.1, 0.05, 0.1, 0, 0]);
    const r2 = computeRiskReport(recovered);

    expect(r2.maxDrawdownPct).toBeCloseTo(-10, 9);
    expect(r2.maxDrawdownPeakDate).toBe('2026-01-01');
    expect(r2.maxDrawdownTroughDate).toBe('2026-01-02');
    expect(r2.maxDrawdownRecoveryDate).toBe('2026-01-04');
    expect(r2.maxDrawdownDurationDays).toBe(3);
    expect(r2.longestUnderwaterDays).toBe(3);
    expect(r2.currentDrawdownPct).toBe(0);
    expect(r2.currentDrawdownDays).toBe(0);
  });

  it('enforces MIN_RISK_DAYS = 5 and MIN_VAR_DAYS = 20 thresholds cleanly', () => {
    expect(MIN_RISK_DAYS).toBe(5);
    expect(MIN_VAR_DAYS).toBe(20);
    expect(ANNUALIZATION_DAYS).toBe(365);

    // 4 valid days: insufficient for risk metrics.
    const r4 = computeRiskReport(buildFromReturns([0.01, -0.02, 0.03, -0.01]));
    expect(r4.obsCount).toBe(4);
    expect(r4.hasEnoughData).toBe(false);
    expect(r4.annualizedVolatilityPct).toBeNull();
    expect(r4.sumStandaloneVolPct).toBeNull();
    expect(r4.diversificationRatio).toBeNull();
    expect(r4.diversificationBenefitPct).toBeNull();
    expect(r4.rows[0].volContributionPp).toBeNull();
    expect(r4.rows[0].riskSharePct).toBeNull();
    expect(r4.rows[0].standaloneVolPct).toBeNull();
    expect(r4.rows[0].riskMinusWeightPp).toBeNull();
    expect(r4.correlation.values).toEqual([[null]]);
    expect(r4.var95Pct).toBeNull();
    expect(r4.cvar95Pct).toBeNull();

    // 19 valid days: enough for risk metrics, insufficient for VaR/CVaR.
    const r19 = computeRiskReport(buildFromReturns(Array.from({ length: 19 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01))));
    expect(r19.obsCount).toBe(19);
    expect(r19.hasEnoughData).toBe(true);
    expect(r19.annualizedVolatilityPct).not.toBeNull();
    expect(r19.var95Pct).toBeNull();
    expect(r19.cvar95Pct).toBeNull();

    // 20 valid days: exact 5% tail = worst 1 observation (-5%).
    const returns20 = [
      0.01, -0.01, 0.02, -0.02, 0.0, -0.05, 0.01, 0.02, -0.01, 0.0, 0.01, -0.01, 0.02, 0.0, -0.02, 0.01, 0.01, 0.0, -0.01, 0.02,
    ];
    const r20 = computeRiskReport(buildFromReturns(returns20));
    expect(r20.obsCount).toBe(20);
    expect(r20.var95Pct).toBeCloseTo(-5, 9);
    expect(r20.cvar95Pct).toBeCloseTo(-5, 9);

    // 40 valid days: exact 5% tail = worst 2 observations (-8% and -4% -> VaR -4%, CVaR -6%).
    const returns40 = [...Array.from({ length: 38 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01)), -0.08, -0.04];
    const r40 = computeRiskReport(buildFromReturns(returns40));
    expect(r40.obsCount).toBe(40);
    expect(r40.var95Pct).toBeCloseTo(-4, 9);
    expect(r40.cvar95Pct).toBeCloseTo(-6, 9);
  });

  it('handles empty portfolioDaily and mismatched group daily lengths safely', () => {
    const empty = computeRiskReport({
      portfolioDaily: [],
      groups: [
        {
          key: 'asset:A',
          label: 'Asset A',
          kind: 'asset',
          currency: 'USD',
          averageWeightPct: 100,
          daily: [],
        },
      ],
    });
    expect(empty.obsCount).toBe(0);
    expect(empty.skippedDays).toBe(0);
    expect(empty.hasEnoughData).toBe(false);
    expect(empty.annualizedVolatilityPct).toBeNull();
    expect(empty.drawdownSeries).toEqual([]);
    expect(empty.maxDrawdownPct).toBe(0);
    expect(empty.maxDrawdownPeakDate).toBeNull();
    expect(empty.maxDrawdownTroughDate).toBeNull();
    expect(empty.maxDrawdownRecoveryDate).toBeNull();
    expect(empty.maxDrawdownDurationDays).toBe(0);
    expect(empty.longestUnderwaterDays).toBe(0);
    expect(empty.currentDrawdownPct).toBe(0);
    expect(empty.currentDrawdownDays).toBe(0);
    expect(empty.rows[0].riskSharePct).toBeNull();
    expect(empty.correlation.values).toEqual([[null]]);

    // Group with fewer daily entries than portfolioDaily defaults missing deltas to 0.
    const base = buildFromReturns([0.01, -0.02, 0.015, -0.01, 0.02]);
    const mismatched = computeRiskReport({
      portfolioDaily: base.portfolioDaily,
      groups: [
        ...base.groups,
        {
          key: 'asset:SHORT',
          label: 'Short Series',
          kind: 'asset',
          currency: 'USD',
          averageWeightPct: 0,
          daily: base.groups[0].daily.slice(0, 2),
        },
      ],
    });
    expect(mismatched.obsCount).toBe(5);
    expect(Number.isFinite(mismatched.rows[1].standaloneVolPct!)).toBe(true);
  });

  it('tracks an unrecovered max drawdown whose duration exceeds any earlier recovered drawdown', () => {
    // Shallow 2-day recovered dd, followed by a deeper 4-day unrecovered dd.
    const fixture = buildFromReturns([-0.02, 0.03, -0.1, -0.01, -0.01, 0.01]);
    const report = computeRiskReport(fixture);

    expect(report.maxDrawdownRecoveryDate).toBeNull();
    expect(report.maxDrawdownDurationDays).toBe(4);
    expect(report.currentDrawdownDays).toBe(4);
    expect(report.longestUnderwaterDays).toBe(4);
  });

  it('recognizes exact recovery to prior peak despite IEEE-754 compounding noise', () => {
    // $100 -> $95 (-5%) -> $100 (+5/95 = +0.05263157894736842) yields 0.9999999999999999 in IEEE-754.
    const fixture = buildFixture({
      groups: [
        {
          key: 'asset:A',
          label: 'Asset A',
          kind: 'asset',
          averageWeightPct: 100,
          startValue: 100,
          dailyGains: [-5, 5, 0, 0, 0, 0],
        },
      ],
      portfolioValues: [100, 95, 100, 100, 100, 100, 100],
    });
    const report = computeRiskReport(fixture);

    expect(report.maxDrawdownPct).toBeCloseTo(-5, 9);
    expect(report.maxDrawdownPeakDate).toBe('2026-01-01');
    expect(report.maxDrawdownTroughDate).toBe('2026-01-02');
    expect(report.maxDrawdownRecoveryDate).toBe('2026-01-03');
    expect(report.maxDrawdownDurationDays).toBe(2);
    expect(report.longestUnderwaterDays).toBe(2);
    expect(report.currentDrawdownPct).toBe(0);
    expect(report.currentDrawdownDays).toBe(0);
    expect(report.drawdownSeries.slice(2).every((p) => p.drawdownPct === 0)).toBe(true);
  });
});
