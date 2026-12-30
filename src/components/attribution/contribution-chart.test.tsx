// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import type { RollupRow } from '../../lib/attribution/rollup';
import { ContributionChart } from './contribution-chart';

const D = (n: number | string) => new Decimal(n);
const ZERO = D(0);

function makeRow(over: Partial<RollupRow> & { key: string; label: string }): RollupRow {
  return {
    id: over.key,
    kind: 'asset',
    currency: 'USD',
    memberCount: 1,
    startValue: D(1000),
    endValue: D(1000),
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
    averageCapital: D(1000),
    averageWeightPct: D(10),
    standaloneReturnPct: ZERO,
    closed: false,
    gaps: [],
    daily: [],
    ...over,
  };
}

function build25RowFixture(): RollupRow[] {
  // 10 all-zero rows (including Cash USD and sub-0.005 rounding-to-zero rows)
  const zeros: RollupRow[] = [
    makeRow({ key: 'cash:USD', kind: 'cash', id: 'USD', label: 'Cash USD' }),
    makeRow({
      key: 'zero:near',
      label: 'Near Zero',
      pricePp: D('0.004'),
      fxPp: D('-0.004'),
      incomePp: D('0.001'),
      contributionPp: D('0.001'),
    }),
    ...Array.from({ length: 8 }, (_, i) => makeRow({ key: `zero:${i}`, label: `Zero ${i + 1}` })),
  ];

  // 8 positive rows (pp: 8 down to 1; ccy gain = pp * 100)
  const positives: RollupRow[] = Array.from({ length: 8 }, (_, idx) => {
    const n = 8 - idx; // 8, 7, 6, 5, 4, 3, 2, 1
    const pricePp = D(n * 0.7);
    const fxPp = D(n * 0.2);
    const incomePp = D(n * 0.1);
    const contributionPp = D(n);
    return makeRow({
      key: `pos:${n}`,
      label: `Pos ${n}`,
      pricePp,
      fxPp,
      incomePp,
      contributionPp,
      priceEffect: pricePp.times(100),
      fxEffect: fxPp.times(100),
      income: incomePp.times(100),
      gain: contributionPp.times(100),
    });
  });

  // 7 negative rows (pp: -1 down to -7; ccy gain = pp * 100)
  const negatives: RollupRow[] = Array.from({ length: 7 }, (_, idx) => {
    const n = idx + 1; // 1, 2, 3, 4, 5, 6, 7
    const pricePp = D(-n * 0.6);
    const fxPp = D(-n * 0.3);
    const incomePp = D(-n * 0.1);
    const contributionPp = D(-n);
    return makeRow({
      key: `neg:${n}`,
      label: `Neg ${n}`,
      pricePp,
      fxPp,
      incomePp,
      contributionPp,
      priceEffect: pricePp.times(100),
      fxEffect: fxPp.times(100),
      income: incomePp.times(100),
      gain: contributionPp.times(100),
    });
  });

  return [...zeros, ...positives, ...negatives];
}

describe('ContributionChart', () => {
  it('filters zero rows, shows top 6 + bottom 6 + Other(3) by default, expands on Show all (15), and preserves legend order', async () => {
    const user = userEvent.setup();
    const rows = build25RowFixture();

    render(<ContributionChart rows={rows} baseCurrency="USD" averageCapital={D(10000)} />);

    const chart = screen.getByTestId('composed-chart');
    expect(chart).toHaveAttribute('data-layout', 'vertical');
    expect(screen.getByTestId('chart-scatter')).toHaveAttribute('data-key', 'net');
    expect(screen.getByTestId('chart-legend')).toHaveAttribute('data-legend-order', 'price,fx,income');
    expect(screen.getByTestId('chart-legend-content')).toHaveAttribute('data-legend-keys', 'price,fx,income');

    // Tooltip renders Price, FX, Income, and appends Net total (stripping Scatter's type="none" net/name entries)
    const tooltip = screen.getByTestId('chart-tooltip-content');
    const tooltipItems = Array.from(tooltip.querySelectorAll('[data-tooltip-item]')).map((el) => el.getAttribute('data-tooltip-item'));
    expect(tooltipItems).toEqual(['price', 'fx', 'income']);
    expect(tooltip).toHaveTextContent('Price');
    expect(tooltip).toHaveTextContent('FX');
    expect(tooltip).toHaveTextContent('Income');
    expect(tooltip).toHaveTextContent('Net total');
    expect(tooltip.textContent?.match(/Net total/g)).toHaveLength(1);
    expect(tooltip.textContent?.indexOf('Income')).toBeLessThan(tooltip.textContent?.indexOf('Net total') ?? -1);

    // Default view: 6 top + Other (3) + 6 bottom = 13 entries; all-zero rows including Cash USD excluded
    const defaultData = JSON.parse(chart.dataset.chartData!) as Array<{
      name: string;
      price: number;
      fx: number;
      income: number;
      net: number;
    }>;
    expect(defaultData).toHaveLength(13);
    expect(defaultData.some((d) => d.name === 'Cash USD' || d.name.startsWith('Zero') || d.name === 'Near Zero')).toBe(false);
    expect(defaultData.map((d) => d.name)).toEqual([
      'Pos 8',
      'Pos 7',
      'Pos 6',
      'Pos 5',
      'Pos 4',
      'Pos 3',
      'Other (3)',
      'Neg 2',
      'Neg 3',
      'Neg 4',
      'Neg 5',
      'Neg 6',
      'Neg 7',
    ]);

    // Omitted rows: Pos 2 (+2), Pos 1 (+1), Neg 1 (-1) => sum net = +2
    const other = defaultData.find((d) => d.name === 'Other (3)')!;
    expect(other).toBeDefined();
    expect(other.price).toBeCloseTo(2 * 0.7 + 1 * 0.7 - 1 * 0.6, 10);
    expect(other.fx).toBeCloseTo(2 * 0.2 + 1 * 0.2 - 1 * 0.3, 10);
    expect(other.income).toBeCloseTo(2 * 0.1 + 1 * 0.1 - 1 * 0.1, 10);
    expect(other.net).toBeCloseTo(2 + 1 - 1, 10);

    // Clicking Show all (15) renders all 15 non-zero rows and removes Other
    await user.click(screen.getByRole('button', { name: 'Show all (15)' }));
    const expandedData = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!) as Array<{ name: string }>;
    expect(expandedData).toHaveLength(15);
    expect(expandedData.some((d) => d.name.startsWith('Other'))).toBe(false);

    // Toggle back to top & bottom
    await user.click(screen.getByRole('button', { name: 'Show top & bottom' }));
    expect(JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!)).toHaveLength(13);
  });

  it('switches values from contributionPp to base-currency gain when toggled to USD and supports controlled unit prop', async () => {
    const user = userEvent.setup();
    const onUnitChange = vi.fn();
    const rows = [
      makeRow({
        key: 'aapl',
        label: 'AAPL',
        pricePp: D(3),
        fxPp: D(1),
        incomePp: D(0.5),
        contributionPp: D(4.5),
        priceEffect: D(300),
        fxEffect: D(100),
        income: D(50),
        gain: D(450),
      }),
    ];

    const { rerender } = render(<ContributionChart rows={rows} baseCurrency="USD" averageCapital={D(10000)} />);

    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
    let parsed = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(parsed[0]).toEqual({ name: 'AAPL', price: 3, fx: 1, income: 0.5, net: 4.5 });
    expect(screen.getByTestId('x-axis-sample')).toHaveTextContent('1.5% 0.0%');

    // Uncontrolled toggle to USD
    await user.click(screen.getByRole('button', { name: 'USD' }));
    parsed = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(parsed[0]).toEqual({ name: 'AAPL', price: 300, fx: 100, income: 50, net: 450 });
    expect(screen.getByTestId('x-axis-sample')).toHaveTextContent('$1.5');

    // Toggle back to %
    await user.click(screen.getByRole('button', { name: '%' }));
    parsed = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(parsed[0].net).toBe(4.5);

    // Controlled toggle invokes onUnitChange
    rerender(<ContributionChart rows={rows} baseCurrency="USD" averageCapital={D(10000)} unit="pp" onUnitChange={onUnitChange} />);
    await user.click(screen.getByRole('button', { name: 'USD' }));
    expect(onUnitChange).toHaveBeenCalledWith('ccy');
  });

  it('keeps top 12 by |net| when fewer than 6 rows exist on one side', () => {
    const rows: RollupRow[] = [
      ...Array.from({ length: 13 }, (_, idx) => {
        const n = idx + 1;
        return makeRow({
          key: `p:${n}`,
          label: `P${n}`,
          pricePp: D(n),
          contributionPp: D(n),
          priceEffect: D(n * 10),
          gain: D(n * 10),
        });
      }),
      makeRow({ key: 'n:1', label: 'N1', pricePp: D(-0.5), contributionPp: D(-0.5), priceEffect: D(-5), gain: D(-5) }),
      makeRow({ key: 'n:2', label: 'N2', pricePp: D(-20), contributionPp: D(-20), priceEffect: D(-200), gain: D(-200) }),
    ];

    render(<ContributionChart rows={rows} baseCurrency="USD" averageCapital={D(1000)} />);

    const data = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!) as Array<{ name: string; net: number }>;
    expect(data).toHaveLength(13);
    // Top 12 by |net| are N2 (-20) and P13..P3 (11 items); omitted are P2 (+2), P1 (+1), N1 (-0.5) => net 2.5
    const other = data.find((d) => d.name === 'Other (3)')!;
    expect(other.net).toBeCloseTo(2.5, 10);
    expect(data.some((d) => d.name === 'N2')).toBe(true);
    expect(data.some((d) => d.name === 'P2')).toBe(false);
  });

  it('falls back to base currency when averageCapital <= 0 and handles empty rows and long labels', () => {
    const rows = [
      makeRow({
        key: 'long',
        label: 'Global Equity Index Fund Class A',
        pricePp: null,
        fxPp: null,
        incomePp: null,
        contributionPp: null,
        priceEffect: D(120),
        fxEffect: D(-20),
        income: D(10),
        gain: D(110),
      }),
    ];

    const { rerender } = render(<ContributionChart rows={rows} baseCurrency="USD" averageCapital={D(0)} unit="pp" />);
    expect(screen.getByRole('button', { name: '%' })).toBeDisabled();
    expect(screen.getByText(/% unavailable/)).toBeInTheDocument();
    const parsed = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(parsed[0]).toEqual({ name: 'Global Equity Index Fund Class A', price: 120, fx: -20, income: 10, net: 110 });
    expect(screen.getByTestId('y-axis-ticks')).toHaveAttribute('data-interval', '0');
    expect(screen.getByTestId('y-axis-ticks')).toHaveTextContent('Global Equity Index…');

    rerender(<ContributionChart rows={[]} baseCurrency="USD" averageCapital={D(-100)} />);
    const axis = screen.getByTestId('x-axis-sample');
    expect(JSON.parse(axis.dataset.domain ?? 'null')).toEqual([0, 1]);
  });

  it('masks tooltip figures as •••• and hides X-axis currency numbers when maskMoney is true in ccy mode', () => {
    const rows = [
      makeRow({
        key: 'aapl',
        label: 'AAPL',
        pricePp: D(3),
        fxPp: D(1),
        incomePp: D(0.5),
        contributionPp: D(4.5),
        priceEffect: D(300),
        fxEffect: D(100),
        income: D(50),
        gain: D(450),
      }),
    ];

    const { rerender } = render(<ContributionChart rows={rows} baseCurrency="USD" averageCapital={D(10000)} unit="ccy" maskMoney />);
    const xAxisMasked = screen.getByTestId('x-axis-sample');
    expect(xAxisMasked).toHaveAttribute('data-hide', 'true');
    expect(xAxisMasked.textContent?.trim()).toBe('');
    const tooltipMasked = screen.getByTestId('chart-tooltip-content');
    expect(tooltipMasked).toHaveTextContent('••••');
    expect(tooltipMasked).not.toHaveTextContent('$1.23');

    // In pp mode, maskMoney keeps percentages visible
    rerender(<ContributionChart rows={rows} baseCurrency="USD" averageCapital={D(10000)} unit="pp" maskMoney />);
    const xAxisPp = screen.getByTestId('x-axis-sample');
    expect(xAxisPp).not.toHaveAttribute('data-hide');
    expect(xAxisPp).toHaveTextContent('1.5%');
    expect(screen.getByTestId('chart-tooltip-content')).toHaveTextContent('1.23%');
    expect(screen.getByTestId('chart-tooltip-content')).not.toHaveTextContent('••••');

    // Forced ccy via averageCapital <= 0 also masks money
    rerender(<ContributionChart rows={rows} baseCurrency="USD" averageCapital={D(0)} unit="pp" maskMoney />);
    expect(screen.getByTestId('x-axis-sample')).toHaveAttribute('data-hide', 'true');
    expect(screen.getByTestId('chart-tooltip-content')).toHaveTextContent('••••');
  });
});
