// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import { CumulativeChart } from './cumulative-chart';

const D = (n: number) => new Decimal(n);

describe('CumulativeChart', () => {
  it('renders a single-day or empty series without NaN axis domains', () => {
    const { rerender } = render(
      <CumulativeChart
        daily={[{ date: '2026-01-05', priceEffect: D(0), fxEffect: D(0), income: D(0), gain: D(0), value: D(1000) }]}
        baseCurrency="USD"
        averageCapital={D(1000)}
      />,
    );
    const axis = screen.getByTestId('y-axis-sample');
    const domain = JSON.parse(axis.dataset.domain ?? 'null') as number[] | null;
    expect(axis.dataset.domain ?? '').not.toContain('NaN');
    expect(domain).toEqual([0, 1]);
    expect(screen.getByTestId('x-axis-date-sample')).toHaveTextContent('Jan 5');

    rerender(<CumulativeChart daily={[]} baseCurrency="USD" averageCapital={D(1000)} />);
    const emptyDomain = JSON.parse(screen.getByTestId('y-axis-sample').dataset.domain ?? 'null') as number[] | null;
    expect(emptyDomain).toEqual([0, 1]);
  });

  it('converts series to percentage points when unit is pp and falls back to currency when averageCapital <= 0', () => {
    const daily = [
      { date: '2026-01-01', priceEffect: D(0), fxEffect: D(0), income: D(0), gain: D(0), value: D(1000) },
      { date: '2026-01-02', priceEffect: D(50), fxEffect: D(10), income: D(5), gain: D(65), value: D(1065) },
    ];
    const { rerender } = render(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(1000)} unit="pp" />);
    const parsed = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(parsed[1].price).toBeCloseTo(5, 6);
    expect(parsed[1].fx).toBeCloseTo(1, 6);
    expect(parsed[1].income).toBeCloseTo(0.5, 6);
    expect(parsed[1].gain).toBeCloseTo(6.5, 6);
    expect(screen.getByRole('button', { name: '%' })).toBeEnabled();

    rerender(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(0)} unit="pp" />);
    const fallback = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(fallback[1].gain).toBe(65);
    expect(screen.getByRole('button', { name: '%' })).toBeDisabled();

    rerender(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(-500)} unit="pp" />);
    const negFallback = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(negFallback[1].gain).toBe(65);
    expect(screen.getByRole('button', { name: '%' })).toBeDisabled();
  });

  it('orders legend Price, FX, Income, Net gain and supports unit toggling', async () => {
    const user = userEvent.setup();
    const onUnitChange = vi.fn();
    const daily = [
      { date: '2026-01-01', priceEffect: D(0), fxEffect: D(0), income: D(0), gain: D(0), value: D(1000) },
      { date: '2026-01-02', priceEffect: D(50), fxEffect: D(-10), income: D(5), gain: D(45), value: D(1045) },
    ];

    const { rerender } = render(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(1000)} />);
    expect(screen.getByTestId('chart-legend')).toHaveAttribute('data-legend-order', 'price,fx,income,gain');

    // Uncontrolled toggle switches from pp (6.5 / 4.5) to ccy (45)
    expect(JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!)[1].gain).toBeCloseTo(4.5, 6);
    await user.click(screen.getByRole('button', { name: 'USD' }));
    expect(JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!)[1].gain).toBe(45);
    await user.click(screen.getByRole('button', { name: '%' }));
    expect(JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!)[1].gain).toBeCloseTo(4.5, 6);

    // Controlled toggle invokes onUnitChange
    rerender(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(1000)} unit="pp" onUnitChange={onUnitChange} />);
    await user.click(screen.getByRole('button', { name: 'USD' }));
    expect(onUnitChange).toHaveBeenCalledWith('ccy');
  });

  it('masks tooltip values and hides Y-axis currency numbers when maskMoney is true in ccy mode, while keeping pp visible', () => {
    const daily = [{ date: '2026-01-02', priceEffect: D(50), fxEffect: D(10), income: D(5), gain: D(65), value: D(1065) }];

    const { rerender } = render(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(1000)} unit="ccy" maskMoney={true} />);
    const yAxisMasked = screen.getByTestId('y-axis-sample');
    expect(yAxisMasked).toHaveAttribute('data-hide', 'true');
    expect(yAxisMasked.textContent?.trim()).toBe('');
    const tooltipMasked = screen.getByTestId('chart-tooltip-content');
    expect(tooltipMasked).toHaveTextContent('••••');
    expect(tooltipMasked).not.toHaveTextContent('1.23');

    // In pp mode, maskMoney preserves percentages
    rerender(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(1000)} unit="pp" maskMoney={true} />);
    const yAxisPp = screen.getByTestId('y-axis-sample');
    expect(yAxisPp).not.toHaveAttribute('data-hide');
    expect(yAxisPp).toHaveTextContent('1.5%');
    expect(screen.getByTestId('chart-tooltip-content')).toHaveTextContent('1.23%');
    expect(screen.getByTestId('chart-tooltip-content')).not.toHaveTextContent('••••');

    // When averageCapital <= 0 forces ccy, maskMoney hides money
    rerender(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(0)} unit="pp" maskMoney={true} />);
    expect(screen.getByTestId('y-axis-sample')).toHaveAttribute('data-hide', 'true');
    expect(screen.getByTestId('chart-tooltip-content')).toHaveTextContent('••••');
  });

  it('applies compact layout, explicit height, and formats currency ticks/tooltips when unmasked', () => {
    const { rerender } = render(
      <CumulativeChart
        daily={[{ date: '2026-01-05', priceEffect: D(0.003), fxEffect: D(0), income: D(0), gain: D(0.003), value: D(1000.003) }]}
        baseCurrency="USD"
        averageCapital={D(0)}
        compact
        height={200}
      />,
    );
    expect(screen.getByTestId('contribution-chart')).toHaveStyle({ height: '200px' });
    expect(screen.getByRole('button', { name: '%' })).toBeDisabled();
    expect(screen.queryByText(/% unavailable/)).not.toBeInTheDocument();
    expect(screen.getByTestId('y-axis-sample')).toHaveTextContent('$1.50');
    expect(screen.getByTestId('chart-tooltip-content')).toHaveTextContent('$1.23');

    rerender(
      <CumulativeChart
        daily={[{ date: 'custom-label', priceEffect: D(10), fxEffect: D(0), income: D(0), gain: D(10), value: D(1010) }]}
        baseCurrency="USD"
        averageCapital={D(1000)}
        unit="ccy"
      />,
    );
    expect(screen.getByTestId('x-axis-date-sample')).toHaveTextContent('custom-label');
  });
});
