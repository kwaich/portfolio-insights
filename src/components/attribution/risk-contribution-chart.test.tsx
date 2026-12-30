// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { RiskRow } from '../../lib/attribution/risk';
import { RiskContributionChart } from './risk-contribution-chart';

function makeRiskRow(over: Partial<RiskRow> & { key: string; label: string }): RiskRow {
  return {
    kind: 'asset',
    currency: 'USD',
    averageWeightPct: 10,
    volContributionPp: 1,
    riskSharePct: 10,
    standaloneVolPct: 15,
    riskMinusWeightPp: 0,
    ...over,
  };
}

describe('RiskContributionChart', () => {
  it('renders Risk share (%) bars alongside Avg weight (%) Scatter dot and filters legend/tooltip scatter internals', () => {
    const rows: RiskRow[] = [
      makeRiskRow({ key: 'eq', label: 'US Equities', riskSharePct: 80, averageWeightPct: 50, volContributionPp: 8 }),
      makeRiskRow({ key: 'bond', label: 'Long Bonds', riskSharePct: -15, averageWeightPct: 30, volContributionPp: -1.5 }),
      makeRiskRow({ key: 'gold', label: 'Gold', riskSharePct: 35, averageWeightPct: 20, volContributionPp: 3.5 }),
    ];

    render(<RiskContributionChart rows={rows} />);

    const chart = screen.getByTestId('composed-chart');
    expect(chart).toHaveAttribute('data-layout', 'vertical');
    expect(screen.getByTestId('chart-scatter')).toHaveAttribute('data-key', 'weight');
    expect(screen.getByTestId('chart-legend')).toHaveAttribute('data-legend-order', 'risk');
    expect(screen.getByTestId('chart-legend-content')).toHaveAttribute('data-legend-keys', 'risk');

    const data = JSON.parse(chart.dataset.chartData!) as Array<{ name: string; risk: number; weight: number | null }>;
    expect(data).toEqual([
      { name: 'US Equities', risk: 80, weight: 50 },
      { name: 'Gold', risk: 35, weight: 20 },
      { name: 'Long Bonds', risk: -15, weight: 30 },
    ]);

    // X-axis spans negative hedge value (-15) through max (80)
    const domain = JSON.parse(screen.getByTestId('x-axis-sample').dataset.domain ?? 'null') as [number, number];
    expect(domain[0]).toBeLessThanOrEqual(-15);
    expect(domain[1]).toBeGreaterThanOrEqual(80);

    // Tooltip renders Risk share + Avg weight once, filtering out Scatter type="none" entries
    const tooltip = screen.getByTestId('chart-tooltip-content');
    const tooltipItems = Array.from(tooltip.querySelectorAll('[data-tooltip-item]')).map((el) => el.getAttribute('data-tooltip-item'));
    expect(tooltipItems).toEqual(['risk']);
    expect(tooltip).toHaveTextContent('Risk share');
    expect(tooltip).toHaveTextContent('Avg weight');
    expect(tooltip).toHaveTextContent('50.00%');
    expect(tooltip.textContent?.match(/Avg weight/g)).toHaveLength(1);
    expect(screen.getByTestId('x-axis-sample')).toHaveTextContent('%');
  });

  it('includes Avg weight in the X-axis extent so the weight dot is never clipped', () => {
    const rows: RiskRow[] = [
      makeRiskRow({ key: 'cash-heavy', label: 'Short Treasuries', riskSharePct: 5, averageWeightPct: 90, volContributionPp: 0.5 }),
      makeRiskRow({ key: 'eq', label: 'Equities', riskSharePct: 95, averageWeightPct: 10, volContributionPp: 9.5 }),
      makeRiskRow({ key: 'edge', label: 'Defensive', riskSharePct: 2, averageWeightPct: 120, volContributionPp: 0.2 }),
    ];

    render(<RiskContributionChart rows={rows} />);

    const domain = JSON.parse(screen.getByTestId('x-axis-sample').dataset.domain ?? 'null') as [number, number];
    expect(domain[1]).toBeGreaterThanOrEqual(120);
  });

  it('toggles between % share and vol pp modes and hides weight dot in vol pp mode', async () => {
    const user = userEvent.setup();
    const onUnitChange = vi.fn();
    const rows: RiskRow[] = [
      makeRiskRow({ key: 'a', label: 'Alpha', riskSharePct: 60, averageWeightPct: 40, volContributionPp: 6.2 }),
      makeRiskRow({ key: 'b', label: 'Beta', riskSharePct: 40, averageWeightPct: 60, volContributionPp: 4.1 }),
    ];

    const { rerender } = render(<RiskContributionChart rows={rows} />);

    const group = screen.getByRole('group', { name: 'Risk chart unit' });
    expect(group).toBeInTheDocument();
    const shareBtn = screen.getByRole('button', { name: '% share' });
    const volBtn = screen.getByRole('button', { name: 'Vol (pp)' });
    expect(shareBtn).toHaveAttribute('aria-pressed', 'true');
    expect(volBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('chart-scatter')).toBeInTheDocument();

    // Uncontrolled toggle to Vol (pp)
    await user.click(volBtn);
    expect(shareBtn).toHaveAttribute('aria-pressed', 'false');
    expect(volBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('chart-scatter')).not.toBeInTheDocument();

    const volData = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!) as Array<{
      name: string;
      risk: number;
      weight?: number;
    }>;
    expect(volData).toEqual([
      { name: 'Alpha', risk: 6.2 },
      { name: 'Beta', risk: 4.1 },
    ]);
    expect(screen.getByTestId('x-axis-sample')).toHaveTextContent('pp');
    const volTooltip = screen.getByTestId('chart-tooltip-content');
    expect(volTooltip).toHaveTextContent('Vol contribution');
    expect(volTooltip).toHaveTextContent('6.20 pp');
    expect(volTooltip).not.toHaveTextContent('Avg weight');

    // Controlled unit prop delegates to onUnitChange
    rerender(<RiskContributionChart rows={rows} unit="share" onUnitChange={onUnitChange} />);
    await user.click(screen.getByRole('button', { name: 'Vol (pp)' }));
    expect(onUnitChange).toHaveBeenCalledWith('vol');
  });

  it('collapses all-positive portfolios with > 12 active rows to Top 12 by magnitude + Other (k) and expands on Show all', async () => {
    const user = userEvent.setup();
    const rows: RiskRow[] = [
      makeRiskRow({ key: 'cash:USD', label: 'Cash USD', riskSharePct: 0, averageWeightPct: 5, volContributionPp: 0 }),
      ...Array.from({ length: 15 }, (_, idx) => {
        const n = idx + 1; // 1..15
        return makeRiskRow({
          key: `item:${n}`,
          label: `Item ${n}`,
          riskSharePct: n,
          averageWeightPct: n * 0.5,
          volContributionPp: n * 0.1,
        });
      }),
    ];

    render(<RiskContributionChart rows={rows} />);

    const defaultData = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!) as Array<{
      name: string;
      risk: number;
      weight: number | null;
    }>;
    expect(defaultData).toHaveLength(13);
    expect(defaultData.map((d) => d.name)).toEqual([
      'Item 15',
      'Item 14',
      'Item 13',
      'Item 12',
      'Item 11',
      'Item 10',
      'Item 9',
      'Item 8',
      'Item 7',
      'Item 6',
      'Item 5',
      'Item 4',
      'Other (3)',
    ]);
    // Omitted: Item 3, 2, 1 => risk sum 6, weight sum 3
    const other = defaultData.find((d) => d.name === 'Other (3)')!;
    expect(other.risk).toBeCloseTo(6, 10);
    expect(other.weight).toBeCloseTo(3, 10);

    await user.click(screen.getByRole('button', { name: 'Show all (15)' }));
    const expandedData = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!) as Array<{ name: string }>;
    expect(expandedData).toHaveLength(15);
    expect(expandedData.some((d) => d.name.startsWith('Other'))).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Show top & bottom' }));
    expect(JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!)).toHaveLength(13);
  });

  it('collapses portfolios with >= 6 positives and >= 6 negatives to Top 6 + Other (k) + Bottom 6', () => {
    const rows: RiskRow[] = [
      ...Array.from({ length: 8 }, (_, idx) => {
        const n = idx + 1;
        return makeRiskRow({ key: `p:${n}`, label: `Pos ${n}`, riskSharePct: n * 5, averageWeightPct: 5, volContributionPp: n * 0.5 });
      }),
      ...Array.from({ length: 7 }, (_, idx) => {
        const n = idx + 1;
        return makeRiskRow({ key: `n:${n}`, label: `Neg ${n}`, riskSharePct: -n * 2, averageWeightPct: 5, volContributionPp: -n * 0.2 });
      }),
    ];

    render(<RiskContributionChart rows={rows} />);

    const defaultData = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!) as Array<{
      name: string;
      risk: number;
      weight: number | null;
    }>;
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
    // Omitted: Pos 2 (10), Pos 1 (5), Neg 1 (-2) => risk sum 13, weight sum 15
    const other = defaultData.find((d) => d.name === 'Other (3)')!;
    expect(other.risk).toBeCloseTo(13, 10);
    expect(other.weight).toBeCloseTo(15, 10);
  });

  it('keeps large-magnitude negative hedges visible after Other (k) when fewer than 6 negatives exist', () => {
    const rows: RiskRow[] = [
      ...Array.from({ length: 12 }, (_, idx) => {
        const n = idx + 1; // 1..12
        return makeRiskRow({ key: `p:${n}`, label: `Pos ${n}`, riskSharePct: n, averageWeightPct: 5, volContributionPp: n * 0.1 });
      }),
      makeRiskRow({ key: 'h:1', label: 'Hedge A', riskSharePct: -15, averageWeightPct: 10, volContributionPp: -1.5 }),
      makeRiskRow({ key: 'h:2', label: 'Hedge B', riskSharePct: -20, averageWeightPct: 10, volContributionPp: -2.0 }),
    ];

    render(<RiskContributionChart rows={rows} />);

    const defaultData = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!) as Array<{
      name: string;
      risk: number;
    }>;
    expect(defaultData.map((d) => d.name)).toEqual([
      'Pos 12',
      'Pos 11',
      'Pos 10',
      'Pos 9',
      'Pos 8',
      'Pos 7',
      'Pos 6',
      'Pos 5',
      'Pos 4',
      'Pos 3',
      'Other (2)',
      'Hedge A',
      'Hedge B',
    ]);
    // Omitted: Pos 2 (2), Pos 1 (1) => risk sum 3
    expect(defaultData.find((d) => d.name === 'Other (2)')!.risk).toBeCloseTo(3, 10);
  });

  it('filters out zero-risk-share rows (e.g. base cash) and shows empty message if none remain', () => {
    const rows: RiskRow[] = [
      makeRiskRow({ key: 'cash:USD', label: 'Cash USD', kind: 'cash', riskSharePct: 0, volContributionPp: 0 }),
      makeRiskRow({ key: 'tiny', label: 'Tiny', riskSharePct: 0.004, volContributionPp: -0.002 }),
      makeRiskRow({ key: 'missing', label: 'Missing', riskSharePct: null, volContributionPp: null }),
    ];

    render(<RiskContributionChart rows={rows} />);

    expect(screen.getByText('No risk contributions to display.')).toBeInTheDocument();
    expect(screen.queryByTestId('composed-chart')).not.toBeInTheDocument();
  });

  it('handles null weights in share mode and truncates long Y-axis labels with interval={0}', () => {
    const rows: RiskRow[] = [
      makeRiskRow({
        key: 'long',
        label: 'Global Equity Index Fund Class A',
        riskSharePct: 100,
        averageWeightPct: null,
        volContributionPp: 12,
      }),
    ];

    render(<RiskContributionChart rows={rows} />);

    const ticks = screen.getByTestId('y-axis-ticks');
    expect(ticks).toHaveAttribute('data-interval', '0');
    expect(ticks).toHaveTextContent('Global Equity Index…');
    expect(screen.getByTestId('chart-tooltip-content')).not.toHaveTextContent('Avg weight');
  });
});
