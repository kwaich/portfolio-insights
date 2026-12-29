import { describe, expect, it } from 'vitest';
import { attribute } from './attribute';
import { synthesizeSnapshotActivities } from './snapshots';

describe('synthesizeSnapshotActivities', () => {
  it('excludes accounts with zero snapshots on or before end', () => {
    const afterEnd = synthesizeSnapshotActivities('h1', 'Manual IRA', [{ date: '2026-02-01', positions: [] }], '2026-01-01', '2026-01-31');
    expect(afterEnd.included).toBe(false);
    expect(afterEnd.activities).toEqual([]);
    expect(afterEnd.warning).toBe('Account "Manual IRA" has no snapshots on or before 2026-01-31 and is excluded.');

    const empty = synthesizeSnapshotActivities('h1', 'Manual IRA', [], '2026-01-01', '2026-01-31');
    expect(empty.included).toBe(false);
    expect(empty.activities).toEqual([]);
    expect(empty.warning).toBe('Account "Manual IRA" has no snapshots on or before 2026-01-31 and is excluded.');
  });

  it('opens at 0 when the first snapshot is after start and closes disappeared holdings on S2', () => {
    const syn = synthesizeSnapshotActivities(
      'h1',
      'Manual IRA',
      [
        {
          date: '2026-01-03',
          positions: [
            { kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '10' },
            { kind: 'cash', currency: 'EUR', quantity: '500' },
          ],
        },
        {
          date: '2026-01-06',
          positions: [
            { kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '12' },
            { kind: 'cash', currency: 'EUR', quantity: '300' },
          ],
        },
        {
          date: '2026-01-08',
          positions: [{ kind: 'cash', currency: 'EUR', quantity: '300' }],
        },
      ],
      '2026-01-01',
      '2026-01-10',
    );
    expect(syn.included).toBe(true);
    expect(syn.warning).toBe(
      'Account "Manual IRA" uses periodic snapshots; quantity changes between snapshots are treated as flows at close price (income and intra-period trades are approximate).',
    );

    const r = attribute({
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-10',
      activities: syn.activities,
      quotes: {
        AAPL: {
          currency: 'USD',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-03', value: 102 },
            { date: '2026-01-06', value: 105 },
            { date: '2026-01-08', value: 108 },
            { date: '2026-01-10', value: 110 },
          ],
        },
      },
      fxToBase: {
        EUR: [
          { date: '2026-01-01', value: 1.1 },
          { date: '2026-01-10', value: 1.12 },
        ],
      },
    });
    const aapl = r.lines.find((l) => l.key === 'asset:AAPL')!;
    expect(aapl.startValue.toNumber()).toBe(0);
    expect(aapl.endValue.toNumber()).toBe(0);
    expect(aapl.reconciled).toBe(true);
    expect(aapl.priceEffect.toNumber()).toBe(3 * 10 + 3 * 12); // (105-102)*10 + (108-105)*12
    const eur = r.lines.find((l) => l.key === 'cash:EUR')!;
    expect(eur.reconciled).toBe(true);
    expect(r.total.reconciled).toBe(true);
  });

  it('uses the latest snapshot <= start as the opening baseline and ignores earlier ones', () => {
    const syn = synthesizeSnapshotActivities(
      'h1',
      'Brokerage',
      [
        {
          date: '2025-11-15',
          positions: [
            { kind: 'security', assetId: 'MSFT', currency: 'USD', quantity: '5' },
            { kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '2' },
          ],
        },
        {
          date: '2026-01-01',
          positions: [
            { kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '10' },
            { kind: 'cash', currency: 'USD', quantity: '1000' },
          ],
        },
        {
          date: '2026-01-05',
          positions: [
            { kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '7' },
            { kind: 'cash', currency: 'USD', quantity: '1250' },
          ],
        },
        {
          date: '2026-02-01',
          positions: [{ kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '99' }],
        },
      ],
      '2026-01-01',
      '2026-01-10',
    );

    expect(syn.included).toBe(true);
    expect(syn.activities).toEqual([
      {
        id: 'snap:h1:2026-01-01:cash:USD',
        date: '2026-01-01',
        accountId: 'h1',
        type: 'TRANSFER_IN',
        assetId: null,
        amount: '1000',
        currency: 'USD',
      },
      {
        id: 'snap:h1:2026-01-01:security:AAPL',
        date: '2026-01-01',
        accountId: 'h1',
        type: 'TRANSFER_IN',
        assetId: 'AAPL',
        quantity: '10',
        currency: 'USD',
      },
      {
        id: 'snap:h1:2026-01-05:cash:USD',
        date: '2026-01-05',
        accountId: 'h1',
        type: 'TRANSFER_IN',
        assetId: null,
        amount: '250',
        currency: 'USD',
      },
      {
        id: 'snap:h1:2026-01-05:security:AAPL',
        date: '2026-01-05',
        accountId: 'h1',
        type: 'TRANSFER_OUT',
        assetId: 'AAPL',
        quantity: '3',
        currency: 'USD',
      },
    ]);

    const r = attribute({
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-10',
      activities: syn.activities,
      quotes: {
        AAPL: {
          currency: 'USD',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-05', value: 104 },
            { date: '2026-01-10', value: 110 },
          ],
        },
      },
      fxToBase: {},
    });
    const aapl = r.lines.find((l) => l.key === 'asset:AAPL')!;
    expect(aapl.startValue.toNumber()).toBe(1000);
    expect(aapl.endValue.toNumber()).toBe(770);
    expect(aapl.netFlows.toNumber()).toBe(-312); // -3 * 104
    expect(aapl.priceEffect.toNumber()).toBe(10 * 4 + 7 * 6); // 40 + 42 = 82
    expect(aapl.reconciled).toBe(true);
    expect(r.total.reconciled).toBe(true);
  });

  it('keeps all snapshots <= end sorted ascending when start is null', () => {
    const syn = synthesizeSnapshotActivities(
      'h2',
      'Roth',
      [
        {
          date: '2026-01-10',
          positions: [{ kind: 'security', assetId: 'VTI', currency: 'USD', quantity: '15' }],
        },
        {
          date: '2026-01-01',
          positions: [{ kind: 'security', assetId: 'VTI', currency: 'USD', quantity: '10' }],
        },
        {
          date: '2026-01-05',
          positions: [{ kind: 'security', assetId: 'VTI', currency: 'USD', quantity: '12' }],
        },
        {
          date: '2026-01-20',
          positions: [{ kind: 'security', assetId: 'VTI', currency: 'USD', quantity: '20' }],
        },
      ],
      null,
      '2026-01-15',
    );

    expect(syn.included).toBe(true);
    expect(syn.activities).toEqual([
      {
        id: 'snap:h2:2026-01-01:security:VTI',
        date: '2026-01-01',
        accountId: 'h2',
        type: 'TRANSFER_IN',
        assetId: 'VTI',
        quantity: '10',
        currency: 'USD',
      },
      {
        id: 'snap:h2:2026-01-05:security:VTI',
        date: '2026-01-05',
        accountId: 'h2',
        type: 'TRANSFER_IN',
        assetId: 'VTI',
        quantity: '2',
        currency: 'USD',
      },
      {
        id: 'snap:h2:2026-01-10:security:VTI',
        date: '2026-01-10',
        accountId: 'h2',
        type: 'TRANSFER_IN',
        assetId: 'VTI',
        quantity: '3',
        currency: 'USD',
      },
    ]);
  });

  it('sums duplicate positions inside one snapshot and treats delta == 0 as a no-op', () => {
    const syn = synthesizeSnapshotActivities(
      'h3',
      'Taxable',
      [
        {
          date: '2026-01-01',
          positions: [
            { kind: 'security', assetId: 'BTC', currency: 'USD', quantity: '0.1' },
            { kind: 'security', assetId: 'BTC', currency: 'USD', quantity: '0.2' },
            { kind: 'cash', currency: 'USD', quantity: '100.25' },
            { kind: 'cash', currency: 'USD', quantity: '49.75' },
          ],
        },
        {
          date: '2026-01-04',
          positions: [
            { kind: 'security', assetId: 'BTC', currency: 'USD', quantity: '0.3' },
            { kind: 'cash', currency: 'USD', quantity: '150' },
          ],
        },
      ],
      '2026-01-01',
      '2026-01-10',
    );

    expect(syn.activities).toEqual([
      {
        id: 'snap:h3:2026-01-01:cash:USD',
        date: '2026-01-01',
        accountId: 'h3',
        type: 'TRANSFER_IN',
        assetId: null,
        amount: '150',
        currency: 'USD',
      },
      {
        id: 'snap:h3:2026-01-01:security:BTC',
        date: '2026-01-01',
        accountId: 'h3',
        type: 'TRANSFER_IN',
        assetId: 'BTC',
        quantity: '0.3',
        currency: 'USD',
      },
    ]);
  });

  it('skips zero-quantity entries in the first snapshot, skips missing/empty assetId, and emits TRANSFER_OUT on quantity decrease', () => {
    const syn = synthesizeSnapshotActivities(
      'h4',
      'Edge Cases',
      [
        {
          date: '2026-01-02',
          positions: [
            { kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '0' },
            { kind: 'cash', currency: 'USD', quantity: '0' },
            { kind: 'security', assetId: '', currency: 'USD', quantity: '5' },
            { kind: 'security', assetId: null, currency: 'USD', quantity: '5' },
            { kind: 'security', currency: 'USD', quantity: '5' },
            { kind: 'security', assetId: 'GOOG', currency: 'USD', quantity: '8' },
            { kind: 'cash', currency: 'EUR', quantity: '200' },
          ],
        },
        {
          date: '2026-01-06',
          positions: [
            { kind: 'security', assetId: 'GOOG', currency: 'USD', quantity: '3' },
            { kind: 'cash', currency: 'EUR', quantity: '50' },
          ],
        },
        {
          date: '2026-01-09',
          positions: [
            { kind: 'security', assetId: 'GOOG', currency: 'USD', quantity: '0' },
            { kind: 'cash', currency: 'EUR', quantity: '0' },
          ],
        },
      ],
      '2026-01-01',
      '2026-01-10',
    );

    expect(syn.activities).toEqual([
      {
        id: 'snap:h4:2026-01-02:cash:EUR',
        date: '2026-01-02',
        accountId: 'h4',
        type: 'TRANSFER_IN',
        assetId: null,
        amount: '200',
        currency: 'EUR',
      },
      {
        id: 'snap:h4:2026-01-02:security:GOOG',
        date: '2026-01-02',
        accountId: 'h4',
        type: 'TRANSFER_IN',
        assetId: 'GOOG',
        quantity: '8',
        currency: 'USD',
      },
      {
        id: 'snap:h4:2026-01-06:cash:EUR',
        date: '2026-01-06',
        accountId: 'h4',
        type: 'TRANSFER_OUT',
        assetId: null,
        amount: '150',
        currency: 'EUR',
      },
      {
        id: 'snap:h4:2026-01-06:security:GOOG',
        date: '2026-01-06',
        accountId: 'h4',
        type: 'TRANSFER_OUT',
        assetId: 'GOOG',
        quantity: '5',
        currency: 'USD',
      },
      {
        id: 'snap:h4:2026-01-09:cash:EUR',
        date: '2026-01-09',
        accountId: 'h4',
        type: 'TRANSFER_OUT',
        assetId: null,
        amount: '50',
        currency: 'EUR',
      },
      {
        id: 'snap:h4:2026-01-09:security:GOOG',
        date: '2026-01-09',
        accountId: 'h4',
        type: 'TRANSFER_OUT',
        assetId: 'GOOG',
        quantity: '3',
        currency: 'USD',
      },
    ]);
  });
});
