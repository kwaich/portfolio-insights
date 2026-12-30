// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import * as riskModule from '../../lib/attribution/risk';
import { MIN_RISK_DAYS, computeRiskReport, type RiskReport } from '../../lib/attribution/risk';
import type { RollupRow } from '../../lib/attribution/rollup';
import type { DailyPoint, PortfolioDailyPoint } from '../../lib/attribution/types';
import { RiskView } from './risk-view';

const D = (n: number | string) => new Decimal(n);
const ZERO = D(0);

function makePortfolioDaily(values: number[], startDay = 1): PortfolioDailyPoint[] {
  const startValue = values[0];
  return values.map((v, i) => ({
    date: `2026-01-${String(startDay + i).padStart(2, '0')}`,
    value: D(v),
    gain: D(v - startValue),
    priceEffect: D(v - startValue),
    fxEffect: ZERO,
    income: ZERO,
    netFlows: ZERO,
    externalFlows: ZERO,
  }));
}

function makeAssetDaily(gains: number[], startDay = 1): DailyPoint[] {
  return gains.map((g, i) => ({
    date: `2026-01-${String(startDay + i).padStart(2, '0')}`,
    value: D(100 + g),
    gain: D(g),
    priceEffect: D(g),
    fxEffect: ZERO,
    income: ZERO,
    netFlows: ZERO,
  }));
}

function makeRollupRow(over: Partial<RollupRow> & { key: string; label: string; daily: DailyPoint[] }): RollupRow {
  return {
    id: over.key,
    kind: 'asset',
    currency: 'USD',
    memberCount: 1,
    startValue: D(100),
    endValue: D(100),
    netFlows: ZERO,
    income: ZERO,
    grossIncome: ZERO,
    feesAndTaxes: ZERO,
    priceEffect: ZERO,
    fxEffect: ZERO,
    gain: ZERO,
    contributionPp: ZERO,
    pricePp: ZERO,
    fxPp: ZERO,
    incomePp: ZERO,
    residual: ZERO,
    reconciled: true,
    averageCapital: D(100),
    averageWeightPct: D(50),
    standaloneReturnPct: ZERO,
    closed: false,
    gaps: [],
    ...over,
  };
}

describe('RiskView', () => {
  it('shows an info alert when fewer than 5 active days exist and still renders DrawdownChart if >= 2 points', () => {
    const portfolioDaily = makePortfolioDaily([1000, 980, 990, 970]); // 3 active days (< MIN_RISK_DAYS = 5)
    const rollupRows = [
      makeRollupRow({
        key: 'asset:A',
        label: 'AAPL',
        averageWeightPct: D(100),
        daily: makeAssetDaily([0, -20, -10, -30]),
      }),
    ];

    render(<RiskView portfolioDaily={portfolioDaily} rollupRows={rollupRows} groupBy="holding" start="2026-01-01" end="2026-01-04" />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('data-variant', 'default');
    expect(alert).toHaveTextContent(
      `Need at least ${MIN_RISK_DAYS} active days to compute volatility, risk attribution, and correlations (3 available).`,
    );

    // Drawdown chart still renders because drawdownSeries has 4 points (>= 2).
    expect(screen.getByText('Underwater drawdown')).toBeInTheDocument();
    expect(screen.getByTestId('composed-chart')).toBeInTheDocument();

    // Full risk sections are hidden until enough active days exist.
    expect(screen.queryByText('Risk contribution')).not.toBeInTheDocument();
    expect(screen.queryByText('Correlation matrix')).not.toBeInTheDocument();
    expect(screen.queryByText('Risk breakdown')).not.toBeInTheDocument();
  });

  it('omits DrawdownChart when fewer than 2 drawdown points exist and renders empty state when rollupRows is empty', () => {
    const { rerender } = render(
      <RiskView
        portfolioDaily={makePortfolioDaily([1000])}
        rollupRows={[makeRollupRow({ key: 'asset:A', label: 'AAPL', averageWeightPct: D(100), daily: makeAssetDaily([0]) })]}
        groupBy="holding"
        start="2026-01-01"
        end="2026-01-01"
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('(0 available)');
    expect(screen.queryByText('Underwater drawdown')).not.toBeInTheDocument();

    rerender(<RiskView portfolioDaily={[]} rollupRows={[]} groupBy="holding" start="2026-01-01" end="2026-01-01" />);
    expect(screen.getByText('No holdings in this period.')).toBeInTheDocument();
  });

  it('renders RiskSummaryCard, DrawdownChart, RiskContributionChart, CorrelationMatrix, and sortable RiskTable with footer totals matching portfolio volatility and 100% risk share', () => {
    const gainsA = [0, 30, -10, 40, -20, 35, -15, 25];
    const gainsB = [0, -5, 10, -8, 12, -6, 9, -4];
    const portfolioValues = gainsA.map((ga, i) => 1000 + ga + gainsB[i]);
    const portfolioDaily = makePortfolioDaily(portfolioValues);
    const rollupRows = [
      makeRollupRow({ key: 'asset:A', label: 'AAPL', averageWeightPct: D(60), daily: makeAssetDaily(gainsA) }),
      makeRollupRow({ key: 'asset:B', label: 'BND', averageWeightPct: D(40), daily: makeAssetDaily(gainsB) }),
    ];

    const expectedReport = computeRiskReport({
      portfolioDaily,
      groups: rollupRows.map((r) => ({
        key: r.key,
        label: r.label,
        kind: r.kind,
        currency: r.currency,
        averageWeightPct: r.averageWeightPct?.toNumber() ?? null,
        daily: r.daily,
      })),
    });

    render(<RiskView portfolioDaily={portfolioDaily} rollupRows={rollupRows} groupBy="holding" start="2026-01-01" end="2026-01-08" />);

    expect(screen.getByText('Close of 2026-01-01 → 2026-01-08')).toBeInTheDocument();
    expect(screen.getByText('Underwater drawdown')).toBeInTheDocument();
    expect(screen.getByText('Risk contribution')).toBeInTheDocument();
    expect(screen.getByText('Correlation matrix')).toBeInTheDocument();
    expect(screen.getByText('Risk breakdown')).toBeInTheDocument();

    const breakdownCard = screen.getByText('Risk breakdown').parentElement!.parentElement!;
    const table = within(breakdownCard).getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Holding' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Standalone vol' })).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Standalone vol' })).toHaveAttribute('title', expect.stringMatching(/weight-scaled/i));
    expect(within(table).getByRole('columnheader', { name: 'Risk share' })).toHaveAttribute('aria-sort', 'descending');

    const bodyRows = within(table.querySelector('tbody')!).getAllByRole('row');
    expect(bodyRows).toHaveLength(2);
    expect(bodyRows[0]).toHaveTextContent('AAPL');
    expect(bodyRows[1]).toHaveTextContent('BND');

    // Negative hedge row shows typographic minus in vol contribution & risk share
    expect(bodyRows[1].textContent).toContain('−');

    const footerCells = Array.from(table.querySelector('tfoot')!.querySelectorAll('td'));
    expect(footerCells[0]).toHaveTextContent('Total');
    expect(footerCells[1]).toHaveTextContent('100.00%');
    expect(footerCells[2]).toHaveTextContent('100.00%');
    expect(footerCells[3]).toHaveTextContent(`${expectedReport.annualizedVolatilityPct!.toFixed(2)} pp`);
    expect(footerCells[4]).toHaveTextContent(`${expectedReport.sumStandaloneVolPct!.toFixed(2)} pp`);
    expect(footerCells[5]).toHaveTextContent('0.00%');
  });

  it('sorts RiskTable columns ascending/descending with nulls pinned to the bottom', async () => {
    const user = userEvent.setup();
    const fakeReport: RiskReport = {
      obsCount: 10,
      skippedDays: 0,
      hasEnoughData: true,
      annualizedVolatilityPct: 12.0,
      sumStandaloneVolPct: 18.0,
      diversificationRatio: 1.5,
      diversificationBenefitPct: 33.33,
      rows: [
        {
          key: 'asset:NULL_A',
          label: 'AlphaNull',
          kind: 'asset',
          currency: 'USD',
          averageWeightPct: null,
          volContributionPp: null,
          riskSharePct: null,
          standaloneVolPct: null,
          riskMinusWeightPp: null,
        },
        {
          key: 'asset:NEG',
          label: 'Bond',
          kind: 'asset',
          currency: 'USD',
          averageWeightPct: 40,
          volContributionPp: -1.5,
          riskSharePct: -12.5,
          standaloneVolPct: 6.0,
          riskMinusWeightPp: -52.5,
        },
        {
          key: 'asset:NULL_B',
          label: 'ZetaNull',
          kind: 'asset',
          currency: 'USD',
          averageWeightPct: null,
          volContributionPp: null,
          riskSharePct: null,
          standaloneVolPct: null,
          riskMinusWeightPp: null,
        },
        {
          key: 'asset:POS',
          label: 'Equity',
          kind: 'asset',
          currency: 'USD',
          averageWeightPct: 60,
          volContributionPp: 13.5,
          riskSharePct: 112.5,
          standaloneVolPct: 12.0,
          riskMinusWeightPp: 52.5,
        },
      ],
      correlation: {
        keys: ['asset:POS', 'asset:NEG'],
        labels: ['Equity', 'Bond'],
        values: [
          [1, -0.3],
          [-0.3, 1],
        ],
      },
      drawdownSeries: [
        { date: '2026-01-01', drawdownPct: 0, peakDate: '2026-01-01' },
        { date: '2026-01-05', drawdownPct: -3.2, peakDate: '2026-01-01' },
      ],
      maxDrawdownPct: -3.2,
      maxDrawdownPeakDate: '2026-01-01',
      maxDrawdownTroughDate: '2026-01-05',
      maxDrawdownRecoveryDate: null,
      maxDrawdownDurationDays: 4,
      longestUnderwaterDays: 4,
      currentDrawdownPct: -3.2,
      currentDrawdownDays: 4,
      var95Pct: null,
      cvar95Pct: null,
    };

    vi.spyOn(riskModule, 'computeRiskReport').mockReturnValueOnce(fakeReport);

    const rollupRows = fakeReport.rows.map((r) => makeRollupRow({ key: r.key, label: r.label, daily: makeAssetDaily([0, 1]) }));
    render(
      <RiskView
        portfolioDaily={makePortfolioDaily([100, 101])}
        rollupRows={rollupRows}
        groupBy="assetType"
        start="2026-01-01"
        end="2026-01-10"
      />,
    );

    const breakdownCard = screen.getByText('Risk breakdown').parentElement!.parentElement!;
    const table = within(breakdownCard).getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Asset type' })).toBeInTheDocument();

    const getOrder = () =>
      within(table.querySelector('tbody')!)
        .getAllByRole('row')
        .map((tr) => tr.querySelector('td')!.textContent?.trim());

    // Default sort: riskSharePct desc -> Equity, Bond, then nulls pinned at bottom
    expect(getOrder()).toEqual(['Equity', 'Bond', 'AlphaNull', 'ZetaNull']);

    // Toggle riskSharePct asc -> Bond, Equity, then nulls still pinned at bottom
    await user.click(within(table).getByRole('button', { name: 'Risk share' }));
    expect(within(table).getByRole('columnheader', { name: 'Risk share' })).toHaveAttribute('aria-sort', 'ascending');
    expect(getOrder()).toEqual(['Bond', 'Equity', 'AlphaNull', 'ZetaNull']);

    // Sort by label defaults to ascending
    await user.click(within(table).getByRole('button', { name: 'Asset type' }));
    expect(within(table).getByRole('columnheader', { name: 'Asset type' })).toHaveAttribute('aria-sort', 'ascending');
    expect(getOrder()).toEqual(['AlphaNull', 'Bond', 'Equity', 'ZetaNull']);

    // Toggle label descending
    await user.click(within(table).getByRole('button', { name: 'Asset type' }));
    expect(within(table).getByRole('columnheader', { name: 'Asset type' })).toHaveAttribute('aria-sort', 'descending');
    expect(getOrder()).toEqual(['ZetaNull', 'Equity', 'Bond', 'AlphaNull']);

    // Sort by standalone vol defaults to descending with nulls pinned bottom
    await user.click(within(table).getByRole('button', { name: 'Standalone vol' }));
    expect(within(table).getByRole('columnheader', { name: 'Standalone vol' })).toHaveAttribute('aria-sort', 'descending');
    expect(getOrder()).toEqual(['Equity', 'Bond', 'AlphaNull', 'ZetaNull']);

    // Null rows render en-dashes across metric cells
    const nullRowCells = Array.from(within(table.querySelector('tbody')!).getByText('AlphaNull').closest('tr')!.querySelectorAll('td'));
    expect(nullRowCells.slice(1).map((c) => c.textContent)).toEqual(['–', '–', '–', '–', '–']);
  });
});
