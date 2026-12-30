// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { SummaryCard } from './summary-card';

const D = (n: number) => new Decimal(n);
const signed = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', signDisplay: 'exceptZero' });
const baseTotal = {
  startValue: D(1000),
  endValue: D(1100),
  netFlows: D(0),
  income: D(15),
  grossIncome: D(20),
  feesAndTaxes: D(-5),
  priceEffect: D(85),
  fxEffect: D(0),
  gain: D(100),
  contributionPp: D(10),
  pricePp: D(8.5),
  fxPp: D(0),
  incomePp: D(1.5),
  residual: D(0),
  reconciled: true,
};

describe('SummaryCard', () => {
  it('adapts headline for single-currency portfolios and shows close-of opening date', () => {
    render(
      <SummaryCard
        total={baseTotal}
        averageCapital={D(1000)}
        hasForeignExposure={false}
        performance={{
          twr: 0.1,
          annualizedTwr: 0.08,
          irr: 0.09,
          annualizedIrr: 0.07,
          volatility: 0.12,
          maxDrawdown: -0.05,
          peakDate: '2025-02-01',
          troughDate: '2025-03-01',
          recoveryDate: null,
        }}
        signed={signed}
        start="2024-12-31"
        end="2026-06-30"
      />,
    );
    expect(screen.getByText(/Total return was \+10\.00% this period\./)).toBeInTheDocument();
    expect(screen.queryByText(/Currency moves contributed/)).not.toBeInTheDocument();
    expect(screen.getByText(/Close of 2024-12-31 → 2026-06-30/)).toBeInTheDocument();
    expect(screen.getByText(/Annualized TWR/)).toBeInTheDocument();
    expect(screen.getByText(/IRR/)).toBeInTheDocument();
    expect(screen.getByText(/annualized/)).toBeInTheDocument();
    expect(screen.getByText(/Gross income/)).toBeInTheDocument();
    expect(screen.getByText(/Fees & taxes/)).toBeInTheDocument();
    expect(screen.getByText(/Volatility/).parentElement).toHaveTextContent('12.00%');
    expect(screen.getByText(/Volatility/).parentElement).not.toHaveTextContent('+12.00%');
    expect(screen.getByText(/Max drawdown/).parentElement).toHaveTextContent('−5.00%');
    expect(screen.getByText(/2025-02-01 → 2025-03-01/)).toBeInTheDocument();
  });

  it('masks currency amounts while preserving percentages when maskMoney is true', () => {
    render(
      <SummaryCard
        total={baseTotal}
        averageCapital={D(1000)}
        hasForeignExposure={true}
        performance={null}
        signed={signed}
        start="2026-01-01"
        end="2026-02-01"
        maskMoney={true}
      />,
    );
    expect(screen.getByText(/Currency moves contributed 0\.00% this period\./)).toBeInTheDocument();
    const masks = screen.getAllByText('••••');
    expect(masks.length).toBeGreaterThanOrEqual(4);
    for (const el of masks) {
      expect(el).not.toHaveClass('text-success');
      expect(el).not.toHaveClass('text-destructive');
      expect(el).not.toHaveClass('text-muted-foreground');
    }
    expect(screen.getByText(/Wealthfolio TWR/)).toBeInTheDocument();
    expect(screen.queryByText(/Annualized TWR/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Risk/)).not.toBeInTheDocument();
  });

  it('shows negative and zero average capital headlines', () => {
    const { rerender } = render(
      <SummaryCard
        total={{ ...baseTotal, feesAndTaxes: D(0), gain: D(0), contributionPp: null, pricePp: null, fxPp: null, incomePp: null }}
        averageCapital={D(-100)}
        hasForeignExposure={false}
        performance={null}
        signed={signed}
        start="2026-01-01"
        end="2026-02-01"
      />,
    );
    expect(screen.getByText(/Average portfolio value was negative during this period/)).toBeInTheDocument();
    expect(screen.queryByText(/Gross income/)).not.toBeInTheDocument();

    rerender(
      <SummaryCard
        total={{ ...baseTotal, feesAndTaxes: D(0), contributionPp: null, pricePp: null, fxPp: null, incomePp: null }}
        averageCapital={D(0)}
        hasForeignExposure={true}
        performance={{
          twr: 0.05,
          annualizedTwr: 0.05,
          irr: null,
          annualizedIrr: null,
          volatility: 0.1,
          maxDrawdown: null,
          peakDate: null,
          troughDate: null,
          recoveryDate: null,
        }}
        signed={signed}
        start="2026-01-01"
        end="2026-02-01"
      />,
    );
    expect(screen.getByText(/No capital was invested during this period/)).toBeInTheDocument();
    expect(screen.queryByText(/Annualized TWR/)).not.toBeInTheDocument();
    expect(screen.getByText(/Volatility/)).toBeInTheDocument();
    expect(screen.queryByText(/Max drawdown/)).not.toBeInTheDocument();
  });

  it('renders n/a instead of NaN% when Wealthfolio TWR is non-finite or null', () => {
    render(
      <SummaryCard
        total={baseTotal}
        averageCapital={D(1000)}
        hasForeignExposure={false}
        performance={{
          twr: Number.NaN,
          annualizedTwr: null,
          irr: null,
          annualizedIrr: null,
          volatility: null,
          maxDrawdown: null,
          peakDate: null,
          troughDate: null,
          recoveryDate: null,
        }}
        signed={signed}
        start="2025-12-31"
        end="2026-12-30"
      />,
    );
    expect(screen.getByText(/Wealthfolio TWR/)).toHaveTextContent('Wealthfolio TWR n/a');
    expect(document.body.textContent).not.toContain('NaN');
  });

  it('shows twrUnavailableReason and ROI when TWR is unavailable on mixed scopes', () => {
    render(
      <SummaryCard
        total={baseTotal}
        averageCapital={D(1000)}
        hasForeignExposure={false}
        performance={{
          twr: null,
          annualizedTwr: null,
          irr: null,
          annualizedIrr: null,
          returnOnCost: 0.117,
          twrUnavailableReason: 'TWR unavailable for mixed transaction and holdings scopes.',
          volatility: null,
          maxDrawdown: null,
          peakDate: null,
          troughDate: null,
          recoveryDate: null,
        }}
        signed={signed}
        start="2025-12-31"
        end="2026-12-30"
      />,
    );
    expect(screen.getByText('TWR unavailable for mixed transaction and holdings scopes.')).toBeInTheDocument();
    expect(screen.getByText(/ROI/).parentElement).toHaveTextContent('+11.70%');
  });
});
