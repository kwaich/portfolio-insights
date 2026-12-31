// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { RiskReport } from '../../lib/attribution/risk';
import { RiskSummaryCard } from './risk-summary-card';

function makeReport(overrides: Partial<RiskReport> = {}): RiskReport {
  return {
    obsCount: 30,
    skippedDays: 0,
    hasEnoughData: true,
    annualizedVolatilityPct: 16.5,
    sumStandaloneVolPct: 22.0,
    diversificationRatio: 1.33,
    diversificationBenefitPct: 25.0,
    rows: [
      {
        key: 'AAPL',
        label: 'AAPL',
        kind: 'asset',
        currency: 'USD',
        averageWeightPct: 50,
        volContributionPp: 10.725,
        riskSharePct: 65,
        standaloneVolPct: 14.0,
        riskMinusWeightPp: 15,
      },
      {
        key: 'BND',
        label: 'BND',
        kind: 'asset',
        currency: 'USD',
        averageWeightPct: 50,
        volContributionPp: 5.775,
        riskSharePct: 35,
        standaloneVolPct: 8.0,
        riskMinusWeightPp: -15,
      },
    ],
    correlation: {
      keys: ['AAPL', 'BND'],
      labels: ['AAPL', 'BND'],
      values: [
        [1, 0.1],
        [0.1, 1],
      ],
    },
    drawdownSeries: [
      { date: '2026-01-01', drawdownPct: 0, peakDate: '2026-01-01' },
      { date: '2026-01-10', drawdownPct: -6.2, peakDate: '2026-01-01' },
      { date: '2026-01-25', drawdownPct: 0, peakDate: '2026-01-25' },
    ],
    maxDrawdownPct: -6.2,
    maxDrawdownPeakDate: '2026-01-01',
    maxDrawdownTroughDate: '2026-01-10',
    maxDrawdownRecoveryDate: '2026-01-25',
    maxDrawdownDurationDays: 24,
    longestUnderwaterDays: 24,
    currentDrawdownPct: -1.5,
    currentDrawdownDays: 4,
    var95Pct: -2.1,
    cvar95Pct: -3.4,
    ...overrides,
  };
}

describe('RiskSummaryCard', () => {
  it('summarizes top risk driver and renders volatility, drawdown dates, diversification, VaR/CVaR, and active days', () => {
    render(<RiskSummaryCard report={makeReport({ skippedDays: 2, longestUnderwaterDays: 30 })} start="2025-12-31" end="2026-01-31" />);

    expect(screen.getByText('AAPL drove 65.00% of portfolio volatility this period.')).toBeInTheDocument();
    expect(screen.getByText(/Close of 2025-12-31 → 2026-01-31/)).toBeInTheDocument();

    const volEl = screen.getByRole('button', { name: /Annualized vol/ });
    expect(volEl).toHaveTextContent('16.50%');
    expect(volEl).not.toHaveTextContent('+16.50%');
    expect(screen.getByText(/√365/)).toBeInTheDocument();

    const maxDdEl = screen.getByRole('button', { name: /Max drawdown/ });
    expect(maxDdEl).toHaveTextContent('−6.20%');
    expect(maxDdEl).toHaveTextContent('2026-01-01 → 2026-01-10 → 2026-01-25');
    expect(screen.getByText(/Duration:/).closest('p')).toHaveTextContent('24d');
    expect(screen.getByText(/Longest underwater:/).closest('p')).toHaveTextContent('30d');

    expect(screen.getByText(/Current drawdown/).parentElement).toHaveTextContent('−1.50%');
    expect(screen.getByText(/4d since peak/)).toBeInTheDocument();

    const divEl = screen.getByRole('button', { name: /Diversification ratio/ });
    expect(divEl).toHaveTextContent('1.33×');
    expect(screen.getByText(/Sum of weight-scaled standalone group volatilities/)).toBeInTheDocument();
    expect(screen.getByText('Weighted standalone sum')).toBeInTheDocument();
    expect(screen.getByText(/22\.00%/)).toBeInTheDocument();
    expect(screen.getByText(/25\.00%/)).toBeInTheDocument();

    const varEl = screen.getByRole('button', { name: /95% daily VaR/ });
    expect(varEl).toHaveTextContent('−2.10%');
    expect(varEl).toHaveTextContent('−3.40%');

    const activeDaysEl = screen.getByRole('button', { name: /Active days/ });
    expect(activeDaysEl).toHaveTextContent('30');
    expect(screen.getByText(/2 skipped days/)).toBeInTheDocument();
  });

  it('shows unrecovered label when maxDrawdownRecoveryDate is null and explains 20-day minimum when VaR is null', () => {
    render(
      <RiskSummaryCard
        report={makeReport({
          obsCount: 12,
          skippedDays: 1,
          maxDrawdownRecoveryDate: null,
          var95Pct: null,
          cvar95Pct: null,
          currentDrawdownPct: 0,
          currentDrawdownDays: 0,
        })}
        start="2026-01-01"
        end="2026-01-15"
      />,
    );

    const maxDdEl = screen.getByRole('button', { name: /Max drawdown/ });
    expect(maxDdEl).toHaveTextContent('2026-01-01 → 2026-01-10 → not yet recovered');

    const varEl = screen.getByRole('button', { name: /95% daily VaR/ });
    expect(varEl).toHaveTextContent('n/a');
    expect(screen.getByText(/Historical 95% daily Value at Risk requires at least 20 active days \(12 available\)\./)).toBeInTheDocument();
    expect(screen.getByText(/1 skipped day/)).toBeInTheDocument();
    expect(screen.queryByText(/since peak/)).not.toBeInTheDocument();
  });

  it('renders flat zero-volatility state without NaN', () => {
    render(
      <RiskSummaryCard
        report={makeReport({
          annualizedVolatilityPct: 0,
          sumStandaloneVolPct: 0,
          diversificationRatio: null,
          diversificationBenefitPct: null,
          maxDrawdownPct: 0,
          maxDrawdownPeakDate: null,
          maxDrawdownTroughDate: null,
          maxDrawdownRecoveryDate: null,
          maxDrawdownDurationDays: 0,
          longestUnderwaterDays: 0,
          currentDrawdownPct: 0,
          currentDrawdownDays: 0,
          rows: [
            {
              key: 'CASH',
              label: 'Cash',
              kind: 'cash',
              currency: 'USD',
              averageWeightPct: 100,
              volContributionPp: 0,
              riskSharePct: null,
              standaloneVolPct: 0,
              riskMinusWeightPp: null,
            },
          ],
        })}
        start="2026-01-01"
        end="2026-01-31"
      />,
    );

    expect(screen.getByText('Portfolio had zero measured volatility during this period.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Annualized vol/ })).toHaveTextContent('0.00%');
    expect(screen.getByRole('button', { name: /Diversification ratio/ })).toHaveTextContent('n/a');
    expect(document.body.textContent).not.toContain('NaN');
  });

  it('uses fallback headlines when volatility is positive without positive risk shares or when volatility is null', () => {
    const { rerender } = render(
      <RiskSummaryCard
        report={makeReport({
          rows: [],
          annualizedVolatilityPct: 12.34,
        })}
        start="2026-01-01"
        end="2026-01-31"
      />,
    );
    expect(screen.getByText('Annualized volatility was 12.34% this period.')).toBeInTheDocument();

    rerender(
      <RiskSummaryCard
        report={makeReport({
          obsCount: 3,
          hasEnoughData: false,
          annualizedVolatilityPct: null,
          sumStandaloneVolPct: null,
          diversificationRatio: null,
          diversificationBenefitPct: null,
          var95Pct: null,
          cvar95Pct: null,
          rows: [],
        })}
        start="2026-01-01"
        end="2026-01-04"
      />,
    );
    expect(screen.getByText('Not enough active days to measure portfolio volatility during this period.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Annualized vol/ })).toHaveTextContent('n/a');
    expect(document.body.textContent).not.toContain('NaN');
  });

  it('hides the since-peak suffix when current drawdown rounds to zero', () => {
    render(
      <RiskSummaryCard
        report={makeReport({
          currentDrawdownPct: -0.001,
          currentDrawdownDays: 5,
        })}
        start="2026-01-01"
        end="2026-01-31"
      />,
    );

    expect(screen.getByText(/Current drawdown/).parentElement).toHaveTextContent('0.00%');
    expect(screen.queryByText(/since peak/)).not.toBeInTheDocument();
  });

  it('hides the max drawdown date span when max drawdown rounds to zero', () => {
    render(
      <RiskSummaryCard
        report={makeReport({
          maxDrawdownPct: -0.001,
          maxDrawdownPeakDate: '2026-01-01',
          maxDrawdownTroughDate: '2026-01-05',
          maxDrawdownRecoveryDate: '2026-01-09',
          maxDrawdownDurationDays: 8,
        })}
        start="2026-01-01"
        end="2026-01-31"
      />,
    );

    const maxDdEl = screen.getByRole('button', { name: /Max drawdown/ });
    expect(maxDdEl).toHaveTextContent('0.00%');
    expect(maxDdEl).not.toHaveTextContent('2026-01-01 →');
    expect(screen.getByText('Portfolio did not fall below a prior peak during this period.')).toBeInTheDocument();
  });
});
