// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DrawdownPoint } from '../../lib/attribution/risk';
import { DrawdownChart } from './drawdown-chart';

describe('DrawdownChart', () => {
  it('renders underwater area series with Y-axis upper bound pinned at 0', () => {
    const series: DrawdownPoint[] = [
      { date: '2026-01-10', drawdownPct: -6.2, peakDate: '2026-01-02' },
      { date: '2026-01-15', drawdownPct: -2.4, peakDate: '2026-01-02' },
      { date: '2026-01-20', drawdownPct: 0, peakDate: '2026-01-20' },
    ];

    render(<DrawdownChart series={series} maxDrawdownTroughDate="2026-01-10" height={240} />);

    expect(screen.getByTestId('contribution-chart')).toHaveStyle({ height: '240px' });
    expect(screen.getByTestId('chart-area')).toHaveAttribute('data-key', 'drawdownPct');

    const axis = screen.getByTestId('y-axis-sample');
    const domain = JSON.parse(axis.dataset.domain ?? 'null') as [number, number] | null;
    expect(domain).not.toBeNull();
    expect(domain![0]).toBeLessThanOrEqual(-6.2);
    expect(domain![1]).toBe(0);
    expect(screen.getByTestId('x-axis-date-sample')).toHaveTextContent('Jan 10');

    const tooltip = screen.getByTestId('chart-tooltip-content');
    expect(tooltip).toHaveTextContent('−6.20%');
    expect(tooltip).toHaveTextContent('Peak: 2026-01-02');
    expect(tooltip).toHaveTextContent('max drawdown trough');
  });

  it('handles flat zero-drawdown series gracefully without NaN domain', () => {
    const series: DrawdownPoint[] = [
      { date: '2026-01-01', drawdownPct: 0, peakDate: '2026-01-01' },
      { date: '2026-01-02', drawdownPct: 0, peakDate: '2026-01-02' },
      { date: '2026-01-03', drawdownPct: 0, peakDate: '2026-01-03' },
    ];

    render(<DrawdownChart series={series} />);

    const axis = screen.getByTestId('y-axis-sample');
    expect(axis.dataset.domain ?? '').not.toContain('NaN');
    const domain = JSON.parse(axis.dataset.domain ?? 'null') as [number, number] | null;
    expect(domain).not.toBeNull();
    expect(Number.isFinite(domain![0])).toBe(true);
    expect(domain![0]).toBeLessThan(0);
    expect(domain![1]).toBe(0);
    expect(axis).toHaveTextContent('0.0%');
  });

  it('handles non-ISO dates and non-finite drawdown points cleanly', () => {
    const series: DrawdownPoint[] = [
      { date: 'custom-date', drawdownPct: Number.NaN, peakDate: 'custom-date' },
      { date: '2026-01-02', drawdownPct: -1.2, peakDate: 'custom-date' },
    ];

    render(<DrawdownChart series={series} />);

    expect(screen.getByTestId('x-axis-date-sample')).toHaveTextContent('custom-date');
    const domain = JSON.parse(screen.getByTestId('y-axis-sample').dataset.domain ?? 'null') as [number, number];
    expect(Number.isFinite(domain[0])).toBe(true);
    expect(domain[1]).toBe(0);
    expect(screen.getByTestId('chart-tooltip-content')).toHaveTextContent('n/a');
  });

  it('renders an empty message when series has fewer than 2 points', () => {
    const { rerender } = render(<DrawdownChart series={[]} />);
    expect(screen.getByText('Not enough active days to plot drawdown.')).toBeInTheDocument();
    expect(screen.queryByTestId('composed-chart')).not.toBeInTheDocument();

    rerender(<DrawdownChart series={[{ date: '2026-01-01', drawdownPct: 0, peakDate: '2026-01-01' }]} />);
    expect(screen.getByText('Not enough active days to plot drawdown.')).toBeInTheDocument();
  });
});
