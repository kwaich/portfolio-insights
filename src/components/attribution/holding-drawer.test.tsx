// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import type { LineResult } from '../../lib/attribution/types';
import { HoldingDrawer } from './holding-drawer';

const D = (n: number) => new Decimal(n);
const makeLine = (over: Partial<LineResult>): LineResult => ({
  key: 'cash:EUR',
  kind: 'cash',
  id: 'EUR',
  currency: 'EUR',
  gaps: [],
  startValue: D(1000),
  endValue: D(1050),
  netFlows: D(0),
  income: D(0),
  grossIncome: D(0),
  feesAndTaxes: D(0),
  priceEffect: D(0),
  fxEffect: D(50),
  gain: D(50),
  contributionPp: D(5),
  pricePp: D(0),
  fxPp: D(5),
  incomePp: D(0),
  residual: D(0),
  reconciled: true,
  averageCapital: D(1000),
  averageWeightPct: D(50),
  standaloneReturnPct: D(5),
  startPrice: null,
  endPrice: null,
  closed: false,
  daily: [{ date: '2026-01-01', priceEffect: D(0), fxEffect: D(0), income: D(0), gain: D(0), value: D(1000) }],
  ...over,
});

describe('HoldingDrawer', () => {
  it('keeps Sheet closed when line is null', () => {
    render(
      <HoldingDrawer
        line={null}
        name=""
        baseCurrency="USD"
        averageCapital={D(2000)}
        start="2026-01-01"
        end="2026-01-10"
        fxMove={null}
        activities={[]}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('handles Cash EUR rows with null prices without rendering NaN and closes on Escape or Close button', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <HoldingDrawer
        line={makeLine({})}
        name="Cash EUR"
        baseCurrency="USD"
        averageCapital={D(2000)}
        start="2026-01-01"
        end="2026-01-10"
        fxMove="EUR / USD: 1.05 → 1.10 (+4.76%)"
        activities={[
          { date: '2026-01-04', type: 'DEPOSIT', assetId: null, amount: '500', currency: 'EUR' },
          { date: '2026-01-05', type: 'DEPOSIT', assetId: null, amount: '100', currency: 'USD' },
          { date: '2026-01-06', type: 'DIVIDEND', assetId: 'AAPL', amount: '20', currency: 'EUR' },
        ]}
        onClose={onClose}
      />,
    );
    expect(screen.getByText('Cash EUR')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('NaN');
    expect(screen.getByText(/EUR \/ USD/)).toBeInTheDocument();
    expect(screen.queryByText(/Price move/)).not.toBeInTheDocument();
    expect(screen.getByText('DEPOSIT')).toBeInTheDocument();
    expect(screen.queryByText('DIVIDEND')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('shows period activities, local price move, Closed badge, and Re-sync prices button for gapped assets', async () => {
    const user = userEvent.setup();
    const onResync = vi.fn();
    const { rerender } = render(
      <HoldingDrawer
        line={makeLine({
          key: 'asset:AAPL',
          kind: 'asset',
          id: 'AAPL',
          currency: 'USD',
          closed: true,
          startPrice: D(100),
          endPrice: D(110),
          grossIncome: D(25),
          feesAndTaxes: D(-3),
          gaps: [{ from: '2026-01-02', to: '2026-01-09', days: 7 }],
        })}
        name="AAPL"
        fullName="Apple Inc."
        baseCurrency="USD"
        averageCapital={D(2000)}
        start="2026-01-01"
        end="2026-01-10"
        fxMove={null}
        activities={[
          { date: '2026-01-01', type: 'BUY', assetId: 'AAPL', quantity: '10', unitPrice: '100', currency: 'USD' }, // on start date: excluded
          { date: '2026-01-05', type: 'DIVIDEND', assetId: 'AAPL', amount: '25', currency: 'USD' },
          { date: '2026-01-08', type: 'SELL', assetId: 'AAPL', quantity: '5', unitPrice: '110', amount: '550', currency: 'USD' },
          { date: '2026-01-10', type: 'SPLIT', assetId: 'AAPL', amount: '2', currency: 'USD' }, // on end date: included
          { date: '2026-01-11', type: 'TRANSFER_IN', assetId: 'AAPL', quantity: '1', currency: 'USD' }, // after end date: excluded
        ]}
        onResync={onResync}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('Apple Inc.')).toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    expect(screen.getByText(/USD 100\.00 → 110\.00/)).toBeInTheDocument();
    expect(screen.getByText('DIVIDEND')).toBeInTheDocument();
    expect(screen.getByText('SELL')).toBeInTheDocument();
    const splitRow = screen.getByText('SPLIT').closest('tr')!;
    expect(splitRow).toHaveTextContent('2×');
    expect(splitRow).not.toHaveTextContent('USD 2.00');
    expect(splitRow.querySelectorAll('td')[3]).toHaveTextContent('–');
    expect(screen.queryByText('BUY')).not.toBeInTheDocument();
    expect(screen.queryByText('TRANSFER_IN')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Re-sync prices' }));
    expect(onResync).toHaveBeenCalledWith('AAPL');

    rerender(
      <HoldingDrawer
        line={makeLine({
          key: 'asset:AAPL',
          kind: 'asset',
          id: 'AAPL',
          currency: 'USD',
          gaps: [{ from: '2026-01-02', to: '2026-01-09', days: 7 }],
        })}
        name="AAPL"
        baseCurrency="USD"
        averageCapital={D(2000)}
        start="2026-01-01"
        end="2026-01-10"
        fxMove={null}
        activities={[]}
        resyncPending={true}
        onResync={onResync}
        onClose={() => {}}
      />,
    );
    const pendingBtn = screen.getByRole('button', { name: 'Re-syncing…' });
    expect(pendingBtn).toBeDisabled();
    expect(screen.getByText('No activities in this period.')).toBeInTheDocument();
  });

  it('masks monetary values without success/destructive coloring while keeping percentages readable when maskMoney is true', () => {
    render(
      <HoldingDrawer
        line={makeLine({
          key: 'asset:SAP',
          kind: 'asset',
          id: 'SAP',
          currency: 'EUR',
          startPrice: D(200),
          endPrice: D(220),
          grossIncome: D(40),
          feesAndTaxes: D(-6),
          averageWeightPct: D(25),
          standaloneReturnPct: D(12.5),
        })}
        name="SAP"
        baseCurrency="USD"
        averageCapital={D(2000)}
        start="2026-01-01"
        end="2026-01-10"
        fxMove="EUR / USD: 1.05 → 1.10 (+4.76%)"
        activities={[{ date: '2026-01-05', type: 'BUY', assetId: 'SAP', quantity: '2', unitPrice: '210', amount: '420', currency: 'EUR' }]}
        onClose={() => {}}
        maskMoney={true}
      />,
    );

    const masks = screen.getAllByText('••••');
    expect(masks.length).toBeGreaterThanOrEqual(4);
    for (const el of masks) {
      expect(el.className).not.toContain('text-success');
      expect(el.className).not.toContain('text-destructive');
    }

    expect(screen.getByText('+25.00%')).toBeInTheDocument();
    expect(screen.getByText('+12.50%')).toBeInTheDocument();
    expect(screen.getByText(/\+4\.76%/)).toBeInTheDocument();
    expect(screen.getByText(/\+10\.00%/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('200.00');
    expect(document.body.textContent).not.toContain('420');
  });

  it('renders fallback dashes when averageWeightPct and standaloneReturnPct are null', () => {
    render(
      <HoldingDrawer
        line={makeLine({
          averageWeightPct: null,
          standaloneReturnPct: null,
        })}
        name="Cash EUR"
        baseCurrency="USD"
        averageCapital={D(0)}
        start="2026-01-01"
        end="2026-01-10"
        fxMove={null}
        activities={[]}
        onClose={() => {}}
      />,
    );
    expect(screen.getAllByText('–')).toHaveLength(2);
  });
});
