import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { activeAssetIds, attribute } from './attribute';
import { addDays } from './series';
import type { AttributionInput, AttributionResult, EngineActivity, PricePoint } from './types';

const D0 = '2026-01-05';
const D1 = '2026-01-06';
const D2 = '2026-01-07';

const act = (a: Partial<EngineActivity> & Pick<EngineActivity, 'date' | 'type'>): EngineActivity => ({ currency: 'SGD', ...a });
const quotes = (currency: string, ...closes: [string, number][]) => ({
  currency,
  points: closes.map(([date, value]) => ({ date, value })),
});

function run(input: Partial<AttributionInput> & Pick<AttributionInput, 'activities'>): AttributionResult {
  const r = attribute({ baseCurrency: 'SGD', start: D0, end: D1, quotes: {}, fxToBase: {}, ...input });
  // Reconciliation must hold in every scenario.
  for (const l of r.lines) {
    expect(l.reconciled, `${l.key} residual ${l.residual}`).toBe(true);
    expect(l.grossIncome.plus(l.feesAndTaxes).equals(l.income), `${l.key} grossIncome + feesAndTaxes !== income`).toBe(true);
  }
  expect(r.total.reconciled, `total residual ${r.total.residual}`).toBe(true);
  expect(r.total.grossIncome.plus(r.total.feesAndTaxes).equals(r.total.income), 'total grossIncome + feesAndTaxes !== income').toBe(true);
  // Contributions sum to the portfolio total.
  if (r.total.contributionPp) {
    const s = r.lines.reduce((a, l) => a + l.contributionPp!.toNumber(), 0);
    expect(s).toBeCloseTo(r.total.contributionPp.toNumber(), 10);
  }
  return r;
}
const line = (r: AttributionResult, key: string) => {
  const l = r.lines.find((x) => x.key === key);
  if (!l) throw new Error(`no line ${key}: ${r.lines.map((x) => x.key)}`);
  return l;
};

describe('worked examples', () => {
  it('1: USD stock, price up and USD down', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000', currency: 'USD' }),
        act({ date: D0, type: 'BUY', assetId: 'AAPL', quantity: '10', unitPrice: '100', currency: 'USD' }),
      ],
      quotes: { AAPL: quotes('USD', [D0, 100], [D1, 110]) },
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.3 },
        ],
      },
    });
    const a = line(r, 'asset:AAPL');
    expect(a.gain.toNumber()).toBe(80);
    expect(a.priceEffect.toNumber()).toBe(130);
    expect(a.fxEffect.toNumber()).toBe(-50);
    expect(r.lines).toHaveLength(1); // USD cash is 0 throughout, so no line
  });

  it('2: contributions on SGD 10,000, no flows', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '10000' }),
        act({ date: D0, type: 'BUY', assetId: 'A', quantity: '60', unitPrice: '100' }),
        act({ date: D0, type: 'BUY', assetId: 'B', quantity: '100', unitPrice: '40' }),
      ],
      quotes: { A: quotes('SGD', [D0, 100], [D1, 105]), B: quotes('SGD', [D0, 40], [D1, 36]) },
    });
    expect(r.averageCapital.toNumber()).toBe(10000);
    expect(line(r, 'asset:A').contributionPp!.toNumber()).toBe(3);
    expect(line(r, 'asset:B').contributionPp!.toNumber()).toBe(-4);
    expect(r.total.contributionPp!.toNumber()).toBe(-1);
    expect(r.total.externalFlows.toNumber()).toBe(0);
  });
});

describe('edge cases', () => {
  it('mid-period buy changes quantity from the next day; flows recorded', () => {
    const r = run({
      end: D2,
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '2100' }),
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '110' }),
      ],
      quotes: { X: quotes('SGD', [D0, 100], [D1, 110], [D2, 120]) },
    });
    const x = line(r, 'asset:X');
    expect(x.priceEffect.toNumber()).toBe(300); // 10×10 on D1, then 20×10 on D2
    expect(x.netFlows.toNumber()).toBe(1100);
    expect(x.startValue.toNumber()).toBe(1000);
    expect(x.endValue.toNumber()).toBe(2400);
    expect(x.gain.toNumber()).toBe(300);
    // Start-of-day capital: D1 = 2100 (1000 stock + 1100 cash), D2 = 2200 + 0 cash.
    expect(r.averageCapital.toNumber()).toBe(2150);
  });

  it('buy above the close puts the execution loss in the price effect', () => {
    const r = run({
      activities: [act({ date: D1, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '101', fee: '1' })],
      quotes: { X: quotes('SGD', [D0, 100], [D1, 100]) },
    });
    expect(line(r, 'asset:X').priceEffect.toNumber()).toBe(-11);
  });

  it('dividend is income on the holding, converted at the payment-date FX rate', () => {
    const r = run({
      end: D2,
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100', currency: 'USD' }),
        act({ date: D1, type: 'DIVIDEND', assetId: 'X', amount: '5', currency: 'USD' }),
      ],
      quotes: { X: quotes('USD', [D0, 100]) },
      fxToBase: {
        USD: [
          { date: D0, value: 1.3 },
          { date: D1, value: 1.4 },
          { date: D2, value: 1.5 },
        ],
      },
    });
    const x = line(r, 'asset:X');
    expect(x.income.toNumber()).toBe(7); // 5 × 1.4
    expect(x.priceEffect.toNumber()).toBe(0);
    expect(x.fxEffect.toNumber()).toBe(200); // 10×100×(1.5−1.3)
    expect(x.gain.toNumber()).toBe(207);
    // The USD 5 sits in USD cash from D2 and gains 5×0.1 FX.
    expect(line(r, 'cash:USD').fxEffect.toNumber()).toBeCloseTo(0.5 - 1000 * 0.2, 10);
  });

  it('split: pre-split quantities are scaled to the split-adjusted price basis', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'SPLIT', assetId: 'X', amount: '2' }),
      ],
      // Adjusted closes: D0 shown as 50 after the 2:1 split.
      quotes: { X: quotes('SGD', [D0, 50], [D1, 55]) },
    });
    const x = line(r, 'asset:X');
    expect(x.startValue.toNumber()).toBe(1000);
    expect(x.endValue.toNumber()).toBe(1100);
    expect(x.priceEffect.toNumber()).toBe(100);
  });

  it('a fully sold holding still shows its realized gain', () => {
    const r = run({
      end: D2,
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'SELL', assetId: 'X', quantity: '10', unitPrice: '112', fee: '1' }),
      ],
      quotes: { X: quotes('SGD', [D0, 100], [D1, 110], [D2, 120]) },
    });
    const x = line(r, 'asset:X');
    expect(x.endValue.toNumber()).toBe(0);
    expect(x.netFlows.toNumber()).toBe(-1119);
    expect(x.priceEffect.toNumber()).toBe(119); // 100 on D1 + 19 sold above close net of fee
    expect(x.gain.toNumber()).toBe(119);
  });

  it('an expired option leaves the period it expires in and is gone afterwards', () => {
    const activities = [
      act({ date: D0, type: 'BUY', assetId: 'C', quantity: '2', unitPrice: '5' }),
      act({ date: D0, type: 'SELL', assetId: 'P', quantity: '1', unitPrice: '3' }),
      act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'C', quantity: '2' }),
      act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'P', quantity: '1' }),
    ];
    const optionQuotes = { C: quotes('SGD', [D0, 5], [D1, 1]), P: quotes('SGD', [D0, 3], [D1, 1]) };
    const r = run({ activities, quotes: optionQuotes });
    expect(line(r, 'asset:C').gain.toNumber()).toBe(-10); // long call loses its premium
    expect(line(r, 'asset:P').gain.toNumber()).toBe(3); // short put keeps its premium
    expect(line(r, 'asset:C').endValue.toNumber()).toBe(0);
    expect(r.warnings).toEqual([]);

    const later = run({ start: D1, end: D2, activities, quotes: optionQuotes });
    expect(later.lines.map((l) => l.key)).toEqual(['cash:SGD']);
  });

  it('option quantities are scaled by the contract multiplier; quotes stay per share', () => {
    const r = run({
      activities: [act({ date: D0, type: 'BUY', assetId: 'C', quantity: '2', unitPrice: '5', amount: '1000' })],
      quotes: { C: quotes('SGD', [D0, 5], [D1, 6]) },
      multipliers: { C: '100' },
    });
    const c = line(r, 'asset:C');
    expect(c.startValue.toNumber()).toBe(1000);
    expect(c.endValue.toNumber()).toBe(1200);
    expect(r.total.reconciled).toBe(true); // cash paid 1000 matches the position's value
  });

  it('base-currency holding has exactly zero FX effect', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'D05', quantity: '100', unitPrice: '40' }),
        act({ date: D0, type: 'BUY', assetId: 'US', quantity: '1', unitPrice: '10', currency: 'USD' }),
      ],
      quotes: { D05: quotes('SGD', [D0, 40], [D1, 41]), US: quotes('USD', [D0, 10], [D1, 10]) },
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.3 },
        ],
      },
    });
    expect(line(r, 'asset:D05').fxEffect.isZero()).toBe(true);
    expect(line(r, 'asset:US').fxEffect.toNumber()).toBeCloseTo(-0.5, 10);
  });

  it('foreign cash gets an FX-only line', () => {
    const r = run({
      activities: [act({ date: D0, type: 'DEPOSIT', amount: '1000', currency: 'USD' })],
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.3 },
        ],
      },
    });
    const c = line(r, 'cash:USD');
    expect(c.fxEffect.toNumber()).toBe(-50);
    expect(c.priceEffect.isZero()).toBe(true);
    expect(c.gain.toNumber()).toBe(-50);
  });

  it('since-inception: buy inside the period counts as a flow with zero start value', () => {
    const r = run({
      start: '2026-01-04',
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000', currency: 'USD' }),
        act({ date: D0, type: 'BUY', assetId: 'AAPL', quantity: '10', unitPrice: '100', currency: 'USD' }),
      ],
      quotes: { AAPL: quotes('USD', [D0, 100], [D1, 110]) },
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.3 },
        ],
      },
    });
    const a = line(r, 'asset:AAPL');
    expect(a.startValue.toNumber()).toBe(0);
    expect(a.netFlows.toNumber()).toBe(1350);
    expect(a.gain.toNumber()).toBe(80);
    expect(r.total.externalFlows.toNumber()).toBe(1350);
  });

  it('produces exact results when an asset is unheld for the first 200 days', () => {
    const start = '2025-01-01';
    const buyDay = addDays(start, 200);
    const end = addDays(start, 210);
    const r = run({
      start,
      end,
      activities: [
        act({ date: start, type: 'DEPOSIT', amount: '10000' }),
        act({ date: buyDay, type: 'BUY', assetId: 'LATE', quantity: '10', unitPrice: '100' }),
      ],
      quotes: { LATE: quotes('SGD', [start, 50], [buyDay, 100], [end, 110]) },
    });
    const late = line(r, 'asset:LATE');
    expect(late.startValue.toNumber()).toBe(0);
    expect(late.priceEffect.toNumber()).toBe(100);
    expect(late.endValue.toNumber()).toBe(1100);
    expect(r.averageCapital.toNumber()).toBe(10000);
  });
});

describe('splits (match Wealthfolio)', () => {
  const holdSplit = (split: Partial<EngineActivity>, closes: [string, number][], extra: EngineActivity[] = []) =>
    run({
      end: D2,
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'SPLIT', assetId: 'X', ...split }),
        ...extra,
      ],
      quotes: { X: quotes('SGD', ...closes) },
    });

  it('falls back to quantity for the ratio when amount is empty', () => {
    const x = line(
      holdSplit({ quantity: '2' }, [
        [D0, 50],
        [D1, 50],
        [D2, 55],
      ]),
      'asset:X',
    );
    expect(x.endValue.toNumber()).toBe(1100);
    expect(x.priceEffect.toNumber()).toBe(100);
  });

  it('handles unadjusted quotes (price halves on the split date)', () => {
    const x = line(
      holdSplit({ amount: '2' }, [
        [D0, 100],
        [D1, 50],
        [D2, 55],
      ]),
      'asset:X',
    );
    expect(x.startValue.toNumber()).toBe(1000);
    expect(x.priceEffect.toNumber()).toBe(100); // no fake −50% drop on the split date
    expect(x.endValue.toNumber()).toBe(1100);
  });

  it('counts the same split recorded twice (e.g. in two accounts) once', () => {
    const r = holdSplit(
      { amount: '2' },
      [
        [D0, 50],
        [D1, 50],
        [D2, 55],
      ],
      [act({ date: D1, type: 'SPLIT', assetId: 'X', amount: '2' })],
    );
    expect(line(r, 'asset:X').endValue.toNumber()).toBe(1100);
  });

  it('handles multiple unadjusted splits with unsorted quote points', () => {
    const r = run({
      start: '2026-01-01',
      end: '2026-01-10',
      activities: [
        act({ date: '2026-01-01', type: 'BUY', assetId: 'S', quantity: '1', unitPrice: '400' }),
        act({ date: '2026-01-03', type: 'SPLIT', assetId: 'S', amount: '2' }),
        act({ date: '2026-01-06', type: 'SPLIT', assetId: 'S', amount: '2' }),
      ],
      quotes: {
        S: quotes('SGD', ['2026-01-10', 105], ['2026-01-01', 400], ['2026-01-06', 100], ['2026-01-03', 200]),
      },
    });
    const s = line(r, 'asset:S');
    expect(s.startValue.toNumber()).toBe(400);
    expect(s.endValue.toNumber()).toBe(420);
    expect(s.priceEffect.toNumber()).toBe(20);
  });
});

describe('cash booking (matches Wealthfolio)', () => {
  it('a USD buy with an fxRate in an SGD account settles from SGD cash, not USD', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1350', accountCurrency: 'SGD' }),
        act({
          date: D0,
          type: 'BUY',
          assetId: 'BLOK',
          quantity: '10',
          unitPrice: '100',
          amount: '1000',
          currency: 'USD',
          accountCurrency: 'SGD',
          fxRate: '1.35',
        }),
      ],
      quotes: { BLOK: quotes('USD', [D0, 100], [D1, 110]) },
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.3 },
        ],
      },
    });
    expect(r.lines.map((l) => l.key)).toEqual(['asset:BLOK']); // SGD cash is 0, no USD cash line
    expect(line(r, 'asset:BLOK').fxEffect.toNumber()).toBe(-50);
    expect(r.total.gain.toNumber()).toBe(80);
  });

  it('a mid-period converted buy at a different rate puts the rate difference in the price effect', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1400', accountCurrency: 'SGD' }),
        act({
          date: D1,
          type: 'BUY',
          assetId: 'BLOK',
          quantity: '10',
          unitPrice: '100',
          amount: '1000',
          currency: 'USD',
          accountCurrency: 'SGD',
          fxRate: '1.36',
        }),
      ],
      quotes: { BLOK: quotes('USD', [D0, 100], [D1, 100]) },
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.35 },
        ],
      },
    });
    const b = line(r, 'asset:BLOK');
    expect(b.netFlows.toNumber()).toBe(1360); // what left SGD cash
    expect(b.priceEffect.toNumber()).toBe(-10); // worth 1350 at market, paid 1360
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(40);
  });

  it('amount is the final cash: dividend amount is already net of tax', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'DIVIDEND', assetId: 'X', amount: '8.5', tax: '1.5' }),
        act({ date: D1, type: 'WITHDRAWAL', amount: '100', fee: '2' }),
      ],
      quotes: { X: quotes('SGD', [D0, 100], [D1, 100]) },
    });
    expect(line(r, 'asset:X').income.toNumber()).toBe(8.5);
    expect(r.total.externalFlows.toNumber()).toBe(-100);
  });
});

describe('price gaps', () => {
  const S = '2026-01-01';
  const E = '2026-01-20';

  it('ignores a gap before the holding was bought (quotes start at first purchase)', () => {
    const r = run({
      start: S,
      end: E,
      activities: [act({ date: '2026-01-15', type: 'BUY', assetId: 'BLOK', quantity: '10', unitPrice: '30' })],
      quotes: { BLOK: quotes('SGD', ['2026-01-15', 30], ['2026-01-16', 31], ['2026-01-19', 32], ['2026-01-20', 32]) },
    });
    expect(line(r, 'asset:BLOK').gaps).toEqual([]);
  });

  it('flags a gap while the holding is held', () => {
    const r = run({
      start: S,
      end: E,
      activities: [act({ date: S, type: 'BUY', assetId: 'BLOK', quantity: '10', unitPrice: '30' })],
      quotes: { BLOK: quotes('SGD', [S, 30], ['2026-01-15', 31], ['2026-01-19', 32], ['2026-01-20', 32]) },
    });
    expect(line(r, 'asset:BLOK').gaps).toEqual([{ from: S, to: '2026-01-15', days: 14 }]);
  });
});

describe('transfers', () => {
  it('handles security TRANSFER_IN and TRANSFER_OUT at market close with split scaling as external flows', () => {
    const r = run({
      end: D2,
      activities: [
        act({ date: D0, type: 'TRANSFER_IN', assetId: 'X', quantity: '10' }),
        act({ date: D1, type: 'SPLIT', assetId: 'X', amount: '2' }),
        act({ date: D2, type: 'TRANSFER_OUT', assetId: 'X', quantity: '5' }),
      ],
      quotes: { X: quotes('SGD', [D0, 50], [D1, 55], [D2, 60]) },
    });
    const x = line(r, 'asset:X');
    // Post-split units: 20 transferred in at 50 (= 1000), 5 out at 60 (= -300), 15 remaining at 60 (= 900).
    expect(x.startValue.toNumber()).toBe(1000);
    expect(x.netFlows.toNumber()).toBe(-300);
    expect(x.endValue.toNumber()).toBe(900);
    expect(x.priceEffect.toNumber()).toBe(200);
    expect(r.total.externalFlows.toNumber()).toBe(-300);
  });

  it('handles cash TRANSFER_IN and TRANSFER_OUT as external flows', () => {
    const r = run({
      activities: [act({ date: D0, type: 'TRANSFER_IN', amount: '500' }), act({ date: D1, type: 'TRANSFER_OUT', amount: '200' })],
    });
    const cash = line(r, 'cash:SGD');
    expect(cash.startValue.toNumber()).toBe(500);
    expect(cash.endValue.toNumber()).toBe(300);
    expect(cash.netFlows.toNumber()).toBe(-200);
    expect(r.total.externalFlows.toNumber()).toBe(-200);
  });
});

describe('income, fees, and taxes', () => {
  it('handles INTEREST and CREDIT both asset-linked and cash-only', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'BOND', quantity: '1', unitPrice: '1000' }),
        act({ date: D1, type: 'INTEREST', assetId: 'BOND', amount: '20' }),
        act({ date: D1, type: 'CREDIT', amount: '5' }),
        act({ date: D1, type: 'DIVIDEND', assetId: 'BOND', quantity: '1', unitPrice: '10', fee: '1', tax: '2' }),
      ],
      quotes: { BOND: quotes('SGD', [D0, 1000], [D1, 1000]) },
    });
    expect(line(r, 'asset:BOND').income.toNumber()).toBe(27); // 20 interest + (10 - 1 - 2) dividend fallback
    expect(line(r, 'cash:SGD').income.toNumber()).toBe(5); // cash-only credit
    expect(line(r, 'cash:SGD').netFlows.toNumber()).toBe(27); // paid out from asset into cash
  });

  it('handles standalone FEE and TAX (asset-linked and cash-only, with amount fallback to fee + tax)', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'FEE', assetId: 'X', amount: '3' }),
        act({ date: D1, type: 'TAX', amount: '0', tax: '4', fee: '1' }), // falls back to fee + tax = 5
        act({ date: D1, type: 'FEE', amount: '', fee: '2' }), // falls back to fee = 2
      ],
      quotes: { X: quotes('SGD', [D0, 100], [D1, 100]) },
    });
    expect(line(r, 'asset:X').income.toNumber()).toBe(-3);
    expect(line(r, 'cash:SGD').income.toNumber()).toBe(-7);
    expect(line(r, 'cash:SGD').netFlows.toNumber()).toBe(-3);
  });
});

describe('trade, split, and adjustment edge cases', () => {
  it('skips BUY/SELL without assetId and warns', () => {
    const r = run({
      activities: [
        act({ date: D1, type: 'BUY', quantity: '1', unitPrice: '10' }),
        act({ date: D1, type: 'SELL', quantity: '1', unitPrice: '10' }),
      ],
    });
    expect(r.lines).toEqual([]);
    expect(r.warnings).toEqual([`BUY on ${D1} has no asset; skipped`, `SELL on ${D1} has no asset; skipped`]);
  });

  it('settles foreign-currency SELL with fxRate into accountCurrency and derives cash when amount is omitted', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'US', quantity: '10', unitPrice: '100', currency: 'USD' }),
        act({
          date: D1,
          type: 'SELL',
          assetId: 'US',
          quantity: '10',
          unitPrice: '105',
          fee: '5',
          currency: 'USD',
          accountCurrency: 'SGD',
          fxRate: '1.32',
        }),
      ],
      quotes: { US: quotes('USD', [D0, 100], [D1, 105]) },
      fxToBase: {
        USD: [
          { date: D0, value: 1.3 },
          { date: D1, value: 1.32 },
        ],
      },
    });
    // Proceeds = (10 * 105 - 5) * 1.32 = 1045 * 1.32 = 1379.40 SGD
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBeCloseTo(1379.4, 10);
    expect(line(r, 'asset:US').netFlows.toNumber()).toBeCloseTo(-1379.4, 10);
  });

  it('ignores non-positive splits, handles ratio 1, reverse splits, multiple splits, and missing/non-positive quote guards', () => {
    const r = run({
      end: '2026-01-12',
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'SPLIT', assetId: 'X', amount: '0' }),
        act({ date: D1, type: 'SPLIT', assetId: 'X', amount: '1' }),
        act({ date: '2026-01-08', type: 'SPLIT', assetId: 'X', amount: '2' }), // > 1 day after D1
        act({ date: '2026-01-10', type: 'SPLIT', assetId: 'X', amount: '0.5' }), // reverse split (> 1 day later)
      ],
      // Unadjusted quotes across 2:1 split (100 -> 50) and 1:2 reverse split (50 -> 100).
      quotes: { X: quotes('SGD', [D0, 100], [D1, 100], ['2026-01-08', 50], ['2026-01-10', 100], ['2026-01-12', 100]) },
    });
    const x = line(r, 'asset:X');
    expect(x.startValue.toNumber()).toBe(1000);
    expect(x.endValue.toNumber()).toBe(1000);
    expect(x.priceEffect.toNumber()).toBe(0);
    expect(r.warnings).toContain(`Ignored split on ${D1} for X: no positive ratio`);

    // Guard: non-positive quote around split does not crash or adjust.
    const guard = run({
      end: D2,
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'Y', quantity: '10', unitPrice: '10' }),
        act({ date: D1, type: 'SPLIT', assetId: 'Y', amount: '2' }),
      ],
      quotes: { Y: quotes('SGD', [D0, 0], [D1, 5], [D2, 5]) },
    });
    expect(line(guard, 'asset:Y').endValue.toNumber()).toBe(100);
  });

  it('closes full option position when OPTION_EXPIRY omits quantity, clamps excess quantity, and falls back on invalid multiplier', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'C1', quantity: '2', unitPrice: '5' }),
        act({ date: D0, type: 'SELL', assetId: 'P1', quantity: '3', unitPrice: '2' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'C1' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'P1', quantity: '99' }),
      ],
      quotes: { C1: quotes('SGD', [D0, 5], [D1, 1]), P1: quotes('SGD', [D0, 2], [D1, 1]) },
      multipliers: { C1: '0', P1: '-5' },
    });
    expect(line(r, 'asset:C1').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:C1').gain.toNumber()).toBe(-10);
    expect(line(r, 'asset:P1').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:P1').gain.toNumber()).toBe(6);
  });

  it('warns with singular and plural counts for unmodelled ADJUSTMENT and unknown activity types', () => {
    const r = run({
      activities: [
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OTHER', amount: '10' }),
        act({ date: D1, type: 'MYSTERY', amount: '1' }),
        act({ date: D1, type: 'MYSTERY', amount: '2' }),
      ],
    });
    expect(r.warnings).toEqual(['Ignored 1 ADJUSTMENT activity', 'Ignored 2 MYSTERY activities']);
  });
});

describe('missing data, FX gaps, and boundary conditions', () => {
  it('falls back to trade prices when quotes are missing and to 0 when no prices or unitPrice exist', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'NOQ', quantity: '2', unitPrice: '25' }),
        act({ date: D0, type: 'TRANSFER_IN', assetId: 'NOP', quantity: '3' }),
        act({ date: D0, type: 'BUY', assetId: 'NOU', quantity: '2', amount: '50' }),
      ],
    });
    expect(line(r, 'asset:NOQ').endValue.toNumber()).toBe(50);
    expect(r.lines.find((l) => l.key === 'asset:NOU')).toBeUndefined();
    expect(r.warnings).toContain('No quotes for NOQ; valued at its trade prices');
    expect(r.warnings).toContain('No prices for NOP; valued at 0');
    expect(r.warnings).toContain('No prices for NOU; valued at 0');
  });

  it('throws when no FX rate exists for a line currency', () => {
    expect(() =>
      attribute({
        baseCurrency: 'SGD',
        start: D0,
        end: D1,
        activities: [act({ date: D0, type: 'DEPOSIT', amount: '100', currency: 'EUR' })],
        quotes: {},
        fxToBase: {},
      }),
    ).toThrow('No EUR/SGD exchange rate available');
  });

  it('returns null contribution percentages when average capital is zero or on a single-day range', () => {
    const zeroCap = run({
      activities: [act({ date: D1, type: 'DEPOSIT', amount: '100' })],
    });
    expect(zeroCap.averageCapital.isZero()).toBe(true);
    expect(zeroCap.total.contributionPp).toBeNull();
    expect(zeroCap.total.pricePp).toBeNull();
    expect(zeroCap.total.fxPp).toBeNull();
    expect(zeroCap.total.incomePp).toBeNull();

    const singleDay = run({
      start: D0,
      end: D0,
      activities: [act({ date: D0, type: 'DEPOSIT', amount: '100' })],
    });
    expect(singleDay.averageCapital.isZero()).toBe(true);
    expect(singleDay.total.contributionPp).toBeNull();
  });

  it('ignores activities after end and reports fxGaps only for kept currencies', () => {
    const r = run({
      start: '2026-01-01',
      end: '2026-01-15',
      activities: [
        // Same-day EUR deposit and withdrawal leaves a zero-activity EUR line that gets dropped.
        act({ date: '2026-01-01', type: 'DEPOSIT', amount: '100', currency: 'EUR' }),
        act({ date: '2026-01-01', type: 'WITHDRAWAL', amount: '100', currency: 'EUR' }),
        act({ date: '2026-01-01', type: 'DEPOSIT', amount: '100', currency: 'USD' }),
        act({ date: '2026-01-20', type: 'DEPOSIT', amount: '999', currency: 'SGD' }), // after end
      ],
      fxToBase: {
        EUR: [{ date: '2026-01-01', value: 1.45 }],
        USD: [{ date: '2026-01-01', value: 1.35 }],
      },
    });
    expect(r.lines.map((l) => l.key)).toEqual(['cash:USD']);
    expect(Object.keys(r.fxGaps)).toEqual(['USD']);
    expect(r.fxGaps.USD).toEqual([{ from: '2026-01-01', to: '2026-01-15', days: 14 }]);
  });

  it('throws on an inverted date range (start > end)', () => {
    expect(() =>
      attribute({
        baseCurrency: 'SGD',
        start: D2,
        end: D0,
        activities: [],
        quotes: {},
        fxToBase: {},
      }),
    ).toThrow(`Invalid date range: start (${D2}) is after end (${D0})`);
  });

  it('returns null contribution percentages when average capital is negative (no sign inversion)', () => {
    const r = run({
      end: D2,
      activities: [
        // Unfunded BUY (no DEPOSIT) that drops on D1 gives negative start-of-day capital on D2.
        act({ date: D0, type: 'BUY', assetId: 'X', quantity: '10', unitPrice: '100' }),
      ],
      quotes: { X: quotes('SGD', [D0, 100], [D1, 80], [D2, 90]) },
    });
    // Start-of-day capital: D1 = 0, D2 = -200 => averageCapital = -100.
    expect(r.averageCapital.toNumber()).toBe(-100);
    expect(r.total.contributionPp).toBeNull();
    expect(r.total.pricePp).toBeNull();
    expect(r.total.fxPp).toBeNull();
    expect(r.total.incomePp).toBeNull();
    expect(line(r, 'asset:X').contributionPp).toBeNull();
  });
});

describe('Wealthfolio parity (P0 fixes)', () => {
  it('settles foreign-currency BUY/SELL in a third accountCurrency and ignores non-positive fxRate', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '900', currency: 'EUR' }),
        act({
          date: D0,
          type: 'BUY',
          assetId: 'US',
          quantity: '10',
          unitPrice: '100',
          amount: '1000',
          currency: 'USD',
          accountCurrency: 'EUR',
          fxRate: '0.90',
        }),
        act({
          date: D1,
          type: 'SELL',
          assetId: 'US',
          quantity: '10',
          unitPrice: '110',
          amount: '1100',
          currency: 'USD',
          accountCurrency: 'EUR',
          fxRate: '0.90',
        }),
      ],
      quotes: { US: quotes('USD', [D0, 100], [D1, 110]) },
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.35 },
        ],
        EUR: [
          { date: D0, value: 1.5 },
          { date: D1, value: 1.5 },
        ],
      },
    });
    expect(line(r, 'cash:EUR').endValue.toNumber()).toBe(1485); // (900 deposit − 900 buy + 990 sell) EUR × 1.5
    expect(r.lines.find((l) => l.key === 'cash:USD')).toBeUndefined();

    // fxRate '0' does not settle in accountCurrency or zero out the cash amount.
    const zeroFx = run({
      activities: [
        act({
          date: D0,
          type: 'BUY',
          assetId: 'US',
          quantity: '1',
          unitPrice: '100',
          amount: '100',
          currency: 'USD',
          accountCurrency: 'EUR',
          fxRate: '0',
        }),
      ],
      quotes: { US: quotes('USD', [D0, 100], [D1, 100]) },
      fxToBase: { USD: [{ date: D0, value: 1.35 }] },
    });
    expect(line(zeroFx, 'cash:USD').endValue.toNumber()).toBe(-135);
    expect(zeroFx.lines.find((l) => l.key === 'cash:EUR')).toBeUndefined();
  });

  it('models DRIP, DIVIDEND_IN_KIND, and STAKING_REWARD as retained income (cash-neutral, adds units)', () => {
    const r = run({
      end: '2026-01-10',
      activities: [
        act({ date: '2026-01-04', type: 'BUY', assetId: 'EQ', quantity: '10', unitPrice: '10' }),
        // Pre-start DRIP adds 1 share (scaled 2x by split on D2 => 2 shares) before opening valuation.
        act({ date: D0, type: 'DIVIDEND', subtype: 'DRIP', assetId: 'EQ', quantity: '1', amount: '10' }),
        // Mid-period dividend-in-kind with normalized casing/hyphens and no amount/unitPrice (valued at close).
        act({ date: D1, type: 'DIVIDEND', subtype: 'dividend-in-kind', assetId: 'EQ', quantity: '2' }),
        act({ date: D2, type: 'SPLIT', assetId: 'EQ', amount: '2' }),
        // Post-split staking reward derived from unitPrice minus costs (no amount).
        act({ date: '2026-01-08', type: 'INTEREST', subtype: 'STAKING_REWARD', assetId: 'SOL', quantity: '1', unitPrice: '20', fee: '1' }),
      ],
      quotes: {
        // Post-split adjusted prices for EQ.
        EQ: quotes('SGD', [D0, 5], [D1, 6], [D2, 6], ['2026-01-10', 7]),
        SOL: quotes('SGD', ['2026-01-08', 20], ['2026-01-10', 22]),
      },
    });
    const eq = line(r, 'asset:EQ');
    // Start (D0): (10 + 1) × 2 × 5 = 110. End (Jan 10): (11 + 2) × 2 × 7 = 182.
    expect(eq.startValue.toNumber()).toBe(110);
    expect(eq.endValue.toNumber()).toBe(182);
    expect(eq.income.toNumber()).toBe(24); // 4 post-split shares × 6 close on D1
    expect(eq.netFlows.toNumber()).toBe(0);
    // Staking reward: income = 19, execution/fee gap = +1 in priceEffect, price gain 20->22 = +2.
    const sol = line(r, 'asset:SOL');
    expect(sol.income.toNumber()).toBe(19);
    expect(sol.endValue.toNumber()).toBe(22);
    expect(sol.netFlows.toNumber()).toBe(0);
    // No cash received for reinvested income (only initial BUY outflow of -100).
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(-100);
  });

  it('uses DRIP unitPrice or derived amount/quantity as fallback tradePrices when quotes are absent', () => {
    const r = run({
      end: D2,
      activities: [
        act({ date: D0, type: 'DIVIDEND', subtype: 'DRIP', assetId: 'A', quantity: '2', unitPrice: '15' }),
        act({ date: D0, type: 'INTEREST', subtype: 'STAKING_REWARD', assetId: 'B', quantity: '2', amount: '40' }),
      ],
    });
    expect(line(r, 'asset:A').endValue.toNumber()).toBe(30);
    expect(line(r, 'asset:B').endValue.toNumber()).toBe(40);
    expect(r.warnings).toContain('No quotes for A; valued at its trade prices');
    expect(r.warnings).toContain('No quotes for B; valued at its trade prices');
  });

  it('closes options on OPTION_EXPIRE, zero-cash OPTION_EXERCISE/OPTION_ASSIGNMENT, and cash-settled OPTION_EXERCISE', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'C1', quantity: '1', unitPrice: '5' }),
        act({ date: D0, type: 'BUY', assetId: 'C2', quantity: '1', unitPrice: '4' }),
        act({ date: D0, type: 'SELL', assetId: 'P1', quantity: '1', unitPrice: '3' }),
        act({ date: D0, type: 'BUY', assetId: 'C3', quantity: '1', unitPrice: '2' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRE', assetId: 'C1', quantity: '1' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXERCISE', assetId: 'C2', quantity: '1', amount: '0' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_ASSIGNMENT', assetId: 'P1', quantity: '1' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXERCISE', assetId: 'C3', quantity: '1', amount: '50' }),
      ],
      quotes: {
        C1: quotes('SGD', [D0, 5], [D1, 1]),
        C2: quotes('SGD', [D0, 4], [D1, 1]),
        P1: quotes('SGD', [D0, 3], [D1, 1]),
        C3: quotes('SGD', [D0, 2], [D1, 2]),
      },
    });
    expect(line(r, 'asset:C1').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:C2').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:P1').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:C3').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:C3').netFlows.toNumber()).toBe(-50);
    expect(line(r, 'asset:C3').priceEffect.toNumber()).toBe(48);
    expect(r.warnings).toEqual([]);
  });

  it('models DIVIDEND RETURN_OF_CAPITAL as capital returned offsetting ex-distribution drop', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'BUY', assetId: 'REIT', quantity: '100', unitPrice: '10' }),
        act({ date: D1, type: 'DIVIDEND', subtype: 'RETURN_OF_CAPITAL', assetId: 'REIT', amount: '50' }),
      ],
      quotes: { REIT: quotes('SGD', [D0, 10], [D1, 9.5]) },
    });
    const reit = line(r, 'asset:REIT');
    expect(reit.income.toNumber()).toBe(0);
    expect(reit.netFlows.toNumber()).toBe(-50);
    expect(reit.priceEffect.toNumber()).toBe(0);
    expect(reit.gain.toNumber()).toBe(0);
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(50);
  });

  it('books negative-proceeds SELL as a cash outflow when signed negative or proven negative', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'A', quantity: '1', unitPrice: '1' }),
        act({ date: D0, type: 'BUY', assetId: 'B', quantity: '1', unitPrice: '100', currency: 'JPY' }),
        act({ date: D0, type: 'BUY', assetId: 'C', quantity: '1', unitPrice: '10' }),
        // Explicit negative amount: cash outflow of 2.
        act({ date: D1, type: 'SELL', assetId: 'A', quantity: '1', unitPrice: '1', fee: '3', amount: '-2' }),
        // Unsigned amount proven negative within 1 JPY minor unit: gross 100 - fee 250 = -150 (amount 150).
        act({ date: D1, type: 'SELL', assetId: 'B', quantity: '1', unitPrice: '100', fee: '250', amount: '150', currency: 'JPY' }),
        // Unsigned amount NOT proven negative (gross 10 - fee 1 = +9): keeps positive proceeds of 9.
        act({ date: D1, type: 'SELL', assetId: 'C', quantity: '1', unitPrice: '10', fee: '1', amount: '9' }),
      ],
      quotes: {
        A: quotes('SGD', [D0, 1], [D1, 1]),
        B: quotes('JPY', [D0, 100], [D1, 100]),
        C: quotes('SGD', [D0, 10], [D1, 10]),
      },
      fxToBase: { JPY: [{ date: D0, value: 0.01 }] },
    });
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(-11 - 2 + 9); // -4
    expect(line(r, 'cash:JPY').endValue.toNumber()).toBe((-100 - 150) * 0.01); // -2.5
    expect(line(r, 'asset:A').priceEffect.toNumber()).toBe(-3);
    expect(line(r, 'asset:B').priceEffect.toNumber()).toBe(-2.5);
  });

  it('classifies external CREDIT as external flow and credit-card INTEREST as negative income', () => {
    const r = run({
      activities: [
        act({ date: D1, type: 'CREDIT', subtype: 'BONUS', amount: '100' }),
        act({ date: D1, type: 'CREDIT', subtype: 'REBATE', amount: '20', isExternal: true }),
        act({ date: D1, type: 'CREDIT', subtype: 'BONUS', amount: '15', isExternal: false }),
        act({ date: D1, type: 'INTEREST', amount: '12', accountType: 'CREDIT_CARD' }),
        act({ date: D1, type: 'INTEREST', amount: '0', fee: '3', accountType: 'CREDIT_CARD' }),
      ],
    });
    const cash = line(r, 'cash:SGD');
    expect(r.total.externalFlows.toNumber()).toBe(120); // BONUS (100) + isExternal override (20)
    expect(cash.income.toNumber()).toBe(0); // +15 internal credit - 12 - 3 CC interest
    expect(cash.endValue.toNumber()).toBe(120);
  });

  it('books security transfer fees and routes zero-quantity transfers to cash', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'TRANSFER_IN', assetId: 'X', quantity: '10', fee: '5' }),
        act({ date: D1, type: 'TRANSFER_OUT', assetId: 'X', quantity: '4', fee: '2' }),
        act({ date: D1, type: 'TRANSFER_IN', assetId: 'X', quantity: '0', amount: '25' }),
      ],
      quotes: { X: quotes('SGD', [D0, 10], [D1, 10]) },
    });
    const x = line(r, 'asset:X');
    expect(x.income.toNumber()).toBe(-2); // D1 transfer-out fee (D0 fee is pre-period)
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(-5 - 2 + 25); // 18
    expect(r.total.externalFlows.toNumber()).toBe(-40 + 25); // -15
  });

  it('closes full option position on quantity "0" and warns when fee/tax is ignored on adjustment closure', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'C1', quantity: '2', unitPrice: '5' }),
        act({ date: D0, type: 'BUY', assetId: 'C2', quantity: '1', unitPrice: '4' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRE', assetId: 'C1', quantity: '0' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXERCISE', assetId: 'C2', quantity: '1', amount: '0', fee: '5' }),
      ],
      quotes: {
        C1: quotes('SGD', [D0, 5], [D1, 1]),
        C2: quotes('SGD', [D0, 4], [D1, 1]),
      },
    });
    expect(line(r, 'asset:C1').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:C2').endValue.toNumber()).toBe(0);
    expect(r.warnings).toEqual([`Ignored fee/tax on OPTION_EXERCISE adjustment for C2 on ${D1}`]);
  });

  it('ignores non-finite or unparseable fxRate without throwing or settling in accountCurrency', () => {
    const r = run({
      activities: [
        act({
          date: D0,
          type: 'BUY',
          assetId: 'US1',
          quantity: '1',
          unitPrice: '100',
          amount: '100',
          currency: 'USD',
          accountCurrency: 'EUR',
          fxRate: 'Infinity',
        }),
        act({
          date: D0,
          type: 'BUY',
          assetId: 'US2',
          quantity: '1',
          unitPrice: '50',
          amount: '50',
          currency: 'USD',
          accountCurrency: 'EUR',
          fxRate: 'not-a-number',
        }),
      ],
      quotes: {
        US1: quotes('USD', [D0, 100], [D1, 100]),
        US2: quotes('USD', [D0, 50], [D1, 50]),
      },
      fxToBase: { USD: [{ date: D0, value: 1.35 }] },
    });
    expect(line(r, 'cash:USD').endValue.toNumber()).toBe(-202.5); // -150 × 1.35
    expect(r.lines.find((l) => l.key === 'cash:EUR')).toBeUndefined();
  });

  it('combines negative-proceeds SELL with cross-currency settlement and ignores gross <= 0 in proven-negative check', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'US', quantity: '1', unitPrice: '1', currency: 'USD' }),
        act({ date: D0, type: 'BUY', assetId: 'Z', quantity: '1', unitPrice: '10', currency: 'SGD' }),
        // USD SELL: gross 1 - fee 3 = -2 USD (proven negative), settled in EUR at fxRate 0.90 => -1.80 EUR outflow.
        act({
          date: D1,
          type: 'SELL',
          assetId: 'US',
          quantity: '1',
          unitPrice: '1',
          fee: '3',
          amount: '2',
          currency: 'USD',
          accountCurrency: 'EUR',
          fxRate: '0.90',
        }),
        // SELL with unitPrice 0 => gross 0, cannot prove negative, keeps positive proceeds of 5.
        act({ date: D1, type: 'SELL', assetId: 'Z', quantity: '1', unitPrice: '0', fee: '3', amount: '5', currency: 'SGD' }),
      ],
      quotes: {
        US: quotes('USD', [D0, 1], [D1, 1]),
        Z: quotes('SGD', [D0, 10], [D1, 10]),
      },
      fxToBase: {
        USD: [{ date: D0, value: 1.35 }],
        EUR: [{ date: D0, value: 1.5 }],
      },
    });
    expect(line(r, 'cash:EUR').endValue.toNumber()).toBeCloseTo(-2.7, 10); // -1.80 EUR × 1.5
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(-5); // -10 buy + 5 sell
  });
});

describe('P1 engine fixes', () => {
  it('orders same-day activities deterministically so openings precede closings and option expiries', () => {
    const r = run({
      activities: [
        // OPTION_EXPIRY listed before same-day BUY and short SELL; SPLIT listed last.
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'CALL', quantity: '1' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'PUT', quantity: '1' }),
        act({ date: D1, type: 'BUY', assetId: 'CALL', quantity: '1', unitPrice: '5', currency: 'SGD' }),
        act({ date: D1, type: 'SELL', assetId: 'PUT', quantity: '1', unitPrice: '3', currency: 'SGD' }),
        // Same-day SPLIT + BUY + SELL: split scales prior-day lots before same-day sell relieves them.
        act({ date: D0, type: 'BUY', assetId: 'EQ', quantity: '10', unitPrice: '100', currency: 'SGD' }),
        act({ date: D1, type: 'SELL', assetId: 'EQ', quantity: '20', unitPrice: '55', currency: 'SGD' }),
        act({ date: D1, type: 'SPLIT', assetId: 'EQ', amount: '2' }),
        // Tie-break by timestamp, createdAt, and id when dates and ranks match.
        act({ date: D1, type: 'DEPOSIT', amount: '10', timestamp: '2026-01-06T09:00:00Z', createdAt: '2026-01-06T09:00:00Z', id: '2' }),
        act({ date: D1, type: 'DEPOSIT', amount: '10', timestamp: '2026-01-06T08:00:00Z', createdAt: '2026-01-06T08:00:00Z', id: '1' }),
        act({ date: D1, type: 'BUY', assetId: 'EQ2', quantity: '1', unitPrice: '10', id: 'b', subtype: 'POSITION_CLOSE' }),
        act({ date: D1, type: 'SELL', assetId: 'EQ2', quantity: '1', unitPrice: '10', id: 'a', subtype: 'POSITION_OPEN' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OTHER', assetId: 'EQ2' }),
        act({ date: D1, type: 'DIVIDEND', subtype: 'RETURN_OF_CAPITAL', assetId: 'EQ2', amount: '1' }),
      ],
      quotes: {
        CALL: quotes('SGD', [D1, 5]),
        PUT: quotes('SGD', [D1, 3]),
        EQ: quotes('SGD', [D0, 50], [D1, 55]),
        EQ2: quotes('SGD', [D1, 10]),
      },
    });
    expect(line(r, 'asset:CALL').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:CALL').gain.toNumber()).toBe(-5);
    expect(line(r, 'asset:PUT').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:PUT').gain.toNumber()).toBe(3);
    expect(line(r, 'asset:EQ').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:EQ').gain.toNumber()).toBe(100);
    expect(line(r, 'asset:EQ2').endValue.toNumber()).toBe(0);
  });

  it('activeAssetIds excludes positions fully closed before start and keeps held or in-period assets', () => {
    const ids = activeAssetIds(
      [
        act({ date: '2025-01-01', type: 'BUY', assetId: 'SOLD', quantity: '10' }),
        act({ date: '2025-02-01', type: 'SPLIT', assetId: 'SOLD', amount: '2' }),
        act({ date: '2025-03-01', type: 'SELL', assetId: 'SOLD', quantity: '20' }),
        act({ date: '2025-01-01', type: 'BUY', assetId: 'EXPIRED', quantity: '1' }),
        act({ date: '2025-06-01', type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'EXPIRED', quantity: '1' }),
        act({ date: '2025-01-01', type: 'BUY', assetId: 'HELD', quantity: '10' }),
        act({ date: '2025-01-01', type: 'DIVIDEND', subtype: 'DRIP', assetId: 'DRIPPED', quantity: '2' }),
        act({ date: '2025-01-01', type: 'TRANSFER_IN', assetId: 'XFER_OUT', quantity: '5' }),
        act({ date: '2025-05-01', type: 'TRANSFER_OUT', assetId: 'XFER_OUT', quantity: '5' }),
        act({ date: '2025-01-01', type: 'BUY', assetId: 'DIV_IN_PERIOD', quantity: '1' }),
        act({ date: '2025-02-01', type: 'SELL', assetId: 'DIV_IN_PERIOD', quantity: '1' }),
        act({ date: '2026-01-06', type: 'DIVIDEND', assetId: 'DIV_IN_PERIOD', amount: '5' }),
        act({ date: '2026-02-01', type: 'BUY', assetId: 'AFTER_END', quantity: '1' }),
      ],
      '2026-01-05',
      '2026-01-10',
    );
    expect(ids.sort()).toEqual(['DIV_IN_PERIOD', 'DRIPPED', 'HELD']);
  });

  it('ignores empty minor-unit quote entries and currency-mismatched or zero unitPrice tradePrices', () => {
    const r = run({
      activities: [
        // Empty GBp quote entry must NOT make GBP trade fall back to GBp (100x off).
        act({ date: D0, type: 'BUY', assetId: 'LON', quantity: '10', unitPrice: '2', currency: 'GBP' }),
        // Foreign-currency trade (EUR) on a USD-quoted asset with no points must not pollute tradePrices.
        act({ date: D0, type: 'BUY', assetId: 'MIX', quantity: '1', unitPrice: '100', currency: 'USD' }),
        act({ date: D1, type: 'BUY', assetId: 'MIX', quantity: '1', unitPrice: '500', currency: 'EUR' }),
        // Foreign-currency DRIP on a USD-quoted asset must not pollute tradePrices either.
        act({
          date: D1,
          type: 'DIVIDEND',
          subtype: 'DRIP',
          assetId: 'MIX',
          quantity: '1',
          unitPrice: '900',
          amount: '900',
          currency: 'EUR',
        }),
        // unitPrice '0' must not push a bogus 0 price.
        act({ date: D0, type: 'BUY', assetId: 'ZERO_P', quantity: '1', unitPrice: '0', amount: '10', currency: 'SGD' }),
        act({ date: D1, type: 'BUY', assetId: 'ZERO_P', quantity: '1', unitPrice: '10', currency: 'SGD' }),
      ],
      quotes: {
        LON: { currency: 'GBp', points: [] },
        MIX: { currency: 'USD', points: [] },
      },
      fxToBase: {
        GBP: [{ date: D0, value: 1.7 }],
        GBp: [{ date: D0, value: 0.017 }],
        USD: [{ date: D0, value: 1.35 }],
        EUR: [{ date: D0, value: 1.5 }],
      },
    });
    expect(line(r, 'asset:LON').currency).toBe('GBP');
    expect(line(r, 'asset:LON').endValue.toNumber()).toBe(34); // 10 × 2 GBP × 1.7
    expect(line(r, 'asset:MIX').currency).toBe('USD');
    expect(line(r, 'asset:MIX').endValue.toNumber()).toBe(405); // 3 × 100 USD × 1.35 (not EUR 500/900)
    expect(line(r, 'asset:ZERO_P').endValue.toNumber()).toBe(20); // valued at 10, not 0
  });

  it('cancels matching same-day internal transfers in externalFlows and reconciles single-leg view', () => {
    const legOut = act({ date: D1, type: 'TRANSFER_OUT', amount: '500', currency: 'SGD' });
    const legIn = act({ date: D1, type: 'TRANSFER_IN', amount: '500', currency: 'SGD' });

    const both = run({
      activities: [act({ date: D0, type: 'DEPOSIT', amount: '1000' }), legOut, legIn],
    });
    expect(both.total.externalFlows.toNumber()).toBe(0);
    expect(line(both, 'cash:SGD').endValue.toNumber()).toBe(1000);

    const single = run({ activities: [act({ date: D0, type: 'DEPOSIT', amount: '1000' }), legOut] });
    expect(single.total.externalFlows.toNumber()).toBe(-500);
    expect(line(single, 'cash:SGD').endValue.toNumber()).toBe(500);
  });

  it('does not let rank-0 SPLIT or ignored ADJUSTMENT poison currency on unquoted assets', () => {
    const r = run({
      activities: [
        act({ date: D1, type: 'SPLIT', assetId: 'UNQ_EMPTY', amount: '2', currency: '' }),
        act({ date: D1, type: 'BUY', assetId: 'UNQ_EMPTY', quantity: '5', unitPrice: '20', currency: 'USD' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OTHER', assetId: 'UNQ_DIFF', currency: 'SGD' }),
        act({ date: D1, type: 'BUY', assetId: 'UNQ_DIFF', quantity: '2', unitPrice: '50', currency: 'USD' }),
      ],
      fxToBase: { USD: [{ date: D0, value: 1.35 }] },
    });
    expect(line(r, 'asset:UNQ_EMPTY').currency).toBe('USD');
    expect(line(r, 'asset:UNQ_EMPTY').endValue.toNumber()).toBe(135); // 5 × 20 USD × 1.35
    expect(line(r, 'asset:UNQ_DIFF').currency).toBe('USD');
    expect(line(r, 'asset:UNQ_DIFF').endValue.toNumber()).toBe(135); // 2 × 50 USD × 1.35
  });

  it('falls back to unitPrice or market close for reinvested income when amount is "0"', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'BUY', assetId: 'STK1', quantity: '10', unitPrice: '100', currency: 'SGD' }),
        act({ date: D1, type: 'DIVIDEND', subtype: 'DRIP', assetId: 'STK1', quantity: '2', unitPrice: '50', amount: '0', currency: 'SGD' }),
        act({ date: D0, type: 'BUY', assetId: 'STK2', quantity: '10', unitPrice: '100', currency: 'SGD' }),
        act({ date: D1, type: 'INTEREST', subtype: 'STAKING_REWARD', assetId: 'STK2', quantity: '1', amount: '0', currency: 'SGD' }),
      ],
      quotes: {
        STK1: quotes('SGD', [D0, 100], [D1, 60]),
        STK2: quotes('SGD', [D0, 100], [D1, 100]),
      },
    });
    // STK1: income = 2 × 50 = 100; execution discount (120 - 100 = 20) plus mark-to-market drop (-400) = -380 price effect.
    expect(line(r, 'asset:STK1').income.toNumber()).toBe(100);
    expect(line(r, 'asset:STK1').priceEffect.toNumber()).toBe(-380);
    // STK2: no unitPrice and amount="0" -> valued at market close (100 income, 0 price effect).
    expect(line(r, 'asset:STK2').income.toNumber()).toBe(100);
    expect(line(r, 'asset:STK2').priceEffect.toNumber()).toBe(0);
  });
});

describe('seeded reconciliation invariants', () => {
  function mulberry32(seed: number) {
    let a = seed;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('reconciles and conserves totals across 30 randomized multi-currency portfolios', () => {
    const rand = mulberry32(42);
    const currencies = ['SGD', 'USD', 'EUR'];
    const assets = [
      { id: 'A', ccy: 'SGD' },
      { id: 'B', ccy: 'USD' },
      { id: 'C', ccy: 'EUR' },
    ];
    const start = '2026-01-01';

    for (let trial = 0; trial < 30; trial++) {
      const numDays = 5 + Math.floor(rand() * 11);
      const end = addDays(start, numDays - 1);
      const activities: EngineActivity[] = [];
      const quotesMap: AttributionInput['quotes'] = {};
      const fxToBase: Record<string, PricePoint[]> = { USD: [], EUR: [] };
      const held = new Map<string, number>();
      let expectedExternalFlows = new Decimal(0);

      for (const asset of assets) {
        quotesMap[asset.id] = { currency: asset.ccy, points: [] };
        held.set(asset.id, 0);
      }

      const prices: Record<string, number> = { A: 50, B: 100, C: 80 };
      const fx: Record<string, number> = { SGD: 1, USD: 1.35, EUR: 1.45 };

      for (let d = 0; d < numDays; d++) {
        const date = addDays(start, d);
        for (const ccy of ['USD', 'EUR']) {
          fx[ccy] = Number((fx[ccy] * (0.97 + rand() * 0.06)).toFixed(4));
          fxToBase[ccy].push({ date, value: fx[ccy] });
        }
        for (const asset of assets) {
          prices[asset.id] = Number((prices[asset.id] * (0.94 + rand() * 0.12)).toFixed(2));
          quotesMap[asset.id].points.push({ date, value: prices[asset.id] });
        }

        if (d === 0 || rand() < 0.25) {
          const ccy = currencies[Math.floor(rand() * currencies.length)];
          const amount = (500 + rand() * 1000).toFixed(2);
          activities.push(act({ date, type: 'DEPOSIT', amount, currency: ccy }));
          if (d > 0) expectedExternalFlows = expectedExternalFlows.plus(new Decimal(amount).times(fx[ccy]));
        }
        if (d > 0 && rand() < 0.2) {
          const ccy = currencies[Math.floor(rand() * currencies.length)];
          const amount = (50 + rand() * 200).toFixed(2);
          activities.push(act({ date, type: 'WITHDRAWAL', amount, currency: ccy }));
          expectedExternalFlows = expectedExternalFlows.minus(new Decimal(amount).times(fx[ccy]));
        }

        const asset = assets[Math.floor(rand() * assets.length)];
        const op = rand();
        if (op < 0.4) {
          const qty = 1 + Math.floor(rand() * 5);
          const execPrice = (prices[asset.id] * (0.98 + rand() * 0.04)).toFixed(2);
          const fee = (rand() * 5).toFixed(2);
          const accountCurrency = rand() < 0.3 && asset.ccy !== 'SGD' ? 'SGD' : asset.ccy;
          activities.push(
            act({
              date,
              type: 'BUY',
              assetId: asset.id,
              quantity: String(qty),
              unitPrice: execPrice,
              fee,
              currency: asset.ccy,
              accountCurrency,
              fxRate: accountCurrency !== asset.ccy ? fx[asset.ccy].toFixed(4) : undefined,
            }),
          );
          held.set(asset.id, (held.get(asset.id) ?? 0) + qty);
        } else if (op < 0.65 && (held.get(asset.id) ?? 0) > 0) {
          const qty = 1 + Math.floor(rand() * held.get(asset.id)!);
          const execPrice = (prices[asset.id] * (0.98 + rand() * 0.04)).toFixed(2);
          const accountCurrency = rand() < 0.3 && asset.ccy !== 'SGD' ? 'SGD' : asset.ccy;
          activities.push(
            act({
              date,
              type: 'SELL',
              assetId: asset.id,
              quantity: String(qty),
              unitPrice: execPrice,
              fee: (rand() * 3).toFixed(2),
              currency: asset.ccy,
              accountCurrency,
              fxRate: accountCurrency !== asset.ccy ? fx[asset.ccy].toFixed(4) : undefined,
            }),
          );
          held.set(asset.id, (held.get(asset.id) ?? 0) - qty);
        } else if (op < 0.75) {
          activities.push(act({ date, type: 'DIVIDEND', assetId: asset.id, amount: (5 + rand() * 20).toFixed(2), currency: asset.ccy }));
        } else if (op < 0.82) {
          activities.push(act({ date, type: 'INTEREST', amount: (2 + rand() * 10).toFixed(2), currency: asset.ccy }));
        } else if (op < 0.88) {
          activities.push(act({ date, type: 'CREDIT', amount: (1 + rand() * 5).toFixed(2), currency: asset.ccy }));
        } else if (op < 0.94) {
          const type = rand() < 0.5 ? 'FEE' : 'TAX';
          activities.push(act({ date, type, amount: (1 + rand() * 4).toFixed(2), currency: asset.ccy }));
        } else if (d > 1 && d < numDays - 1 && trial % 3 === 0) {
          activities.push(act({ date, type: 'SPLIT', assetId: asset.id, amount: '2' }));
          held.set(asset.id, (held.get(asset.id) ?? 0) * 2);
        }
      }

      const r = run({ start, end, activities, quotes: quotesMap, fxToBase });
      expect(r.total.externalFlows.minus(expectedExternalFlows).abs().lte('1e-9')).toBe(true);
    }
  });
});

describe('extended Wealthfolio activity types', () => {
  it('reconciles same-day CONVERSION_OUT + CONVERSION_IN with FX spread vs close rates', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000', currency: 'USD' }),
        act({ date: D1, type: 'CONVERSION_OUT', amount: '1000', currency: 'USD' }),
        act({ date: D1, type: 'CONVERSION_IN', amount: '1320', currency: 'SGD' }),
      ],
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.34 },
        ],
      },
    });
    expect(line(r, 'cash:USD').endValue.toNumber()).toBe(0);
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(1320);
    expect(r.warnings).toEqual([]);
  });

  it('handles security CONVERSION_OUT/CONVERSION_IN with fee', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '100' }),
        act({ date: D0, type: 'BUY', assetId: 'OLD', quantity: '10', unitPrice: '10' }),
        act({ date: D1, type: 'CONVERSION_OUT', assetId: 'OLD', quantity: '10', fee: '5' }),
        act({ date: D1, type: 'CONVERSION_IN', assetId: 'NEW', quantity: '20' }),
      ],
      quotes: {
        OLD: quotes('SGD', [D0, 10], [D1, 10]),
        NEW: quotes('SGD', [D1, 5]),
      },
    });
    expect(line(r, 'asset:OLD').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:OLD').income.toNumber()).toBe(-5);
    expect(line(r, 'asset:NEW').endValue.toNumber()).toBe(100);
    expect(r.warnings).toEqual([]);
  });

  it('tracks pre-start CONVERSION_IN/CONVERSION_OUT positions in activeAssetIds', () => {
    const acts = [
      act({ date: '2025-12-01', type: 'CONVERSION_IN', assetId: 'CONV_CLOSED', quantity: '10' }),
      act({ date: '2025-12-10', type: 'CONVERSION_OUT', assetId: 'CONV_CLOSED', quantity: '10' }),
      act({ date: '2025-12-10', type: 'CONVERSION_IN', assetId: 'CONV_OPEN', quantity: '5' }),
    ];
    expect(activeAssetIds(acts, D0, D1)).toEqual(['CONV_OPEN']);
  });

  it('closes a short option on cash-settled OPTION_ASSIGNMENT and debits cash', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'SELL', subtype: 'SELL_TO_OPEN', assetId: 'PUT1', quantity: '1', unitPrice: '2' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_ASSIGNMENT', assetId: 'PUT1', quantity: '1', amount: '500' }),
      ],
      multipliers: { PUT1: '100' },
      quotes: { PUT1: quotes('SGD', [D0, 2], [D1, 5]) },
    });
    const opt = line(r, 'asset:PUT1');
    expect(opt.endValue.toNumber()).toBe(0);
    expect(opt.netFlows.toNumber()).toBe(500);
    expect(opt.priceEffect.toNumber()).toBe(-300);
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(700);
    expect(r.warnings).toEqual([]);
  });

  it('handles signed negative cash settlement and zero-held option settlements safely', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'BUY', assetId: 'CALL1', quantity: '1', unitPrice: '2' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXERCISE', assetId: 'CALL1', quantity: '1', amount: '-50' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'ORPHAN_EXP', quantity: '1' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_ASSIGNMENT', assetId: 'ORPHAN_CASH', quantity: '1', amount: '25' }),
      ],
      multipliers: { CALL1: '100' },
      quotes: {
        CALL1: quotes('SGD', [D0, 2], [D1, 0]),
        ORPHAN_EXP: quotes('SGD', [D0, 1], [D1, 1]),
        ORPHAN_CASH: quotes('SGD', [D0, 1], [D1, 1]),
      },
    });
    expect(line(r, 'asset:CALL1').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:CALL1').netFlows.toNumber()).toBe(50);
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(1000 - 200 - 50 - 25);
    expect(r.lines.find((l) => l.key === 'asset:ORPHAN_EXP')).toBeUndefined();
    expect(line(r, 'asset:ORPHAN_CASH').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:ORPHAN_CASH').netFlows.toNumber()).toBe(25);
    expect(r.warnings).toEqual([]);
  });

  it('excludes pre-start cash-settled OPTION_EXERCISE positions in activeAssetIds and ignores zero-held settlements', () => {
    const acts = [
      act({ date: '2025-12-01', type: 'BUY', assetId: 'CALL1', quantity: '1', unitPrice: '2' }),
      act({ date: '2025-12-20', type: 'ADJUSTMENT', subtype: 'OPTION_EXERCISE', assetId: 'CALL1', quantity: '1', amount: '400' }),
      act({ date: '2025-12-20', type: 'ADJUSTMENT', subtype: 'OPTION_EXPIRY', assetId: 'ORPHAN', quantity: '1' }),
    ];
    expect(activeAssetIds(acts, D0, D1, { CALL1: '100' })).toEqual([]);
  });

  it('handles ADJUSTMENT RETURN_OF_CAPITAL, NOTIONAL_DISTRIBUTION, LIABILITY_INTEREST_ACCRUAL, and LIABILITY_PRINCIPAL_PAYMENT', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'BUY', assetId: 'REIT', quantity: '100', unitPrice: '10' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', assetId: 'REIT', amount: '50' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', assetId: 'REIT', amount: '20' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'LIABILITY_INTEREST_ACCRUAL', amount: '15' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'LIABILITY_PRINCIPAL_PAYMENT', amount: '200' }),
      ],
      quotes: { REIT: quotes('SGD', [D0, 10], [D1, 9.5]) },
    });
    expect(line(r, 'asset:REIT').netFlows.toNumber()).toBe(-50);
    expect(line(r, 'asset:REIT').income.toNumber()).toBe(0);
    expect(line(r, 'cash:SGD').income.toNumber()).toBe(-15);
    expect(line(r, 'cash:SGD').netFlows.toNumber()).toBe(50 - 200);
    expect(r.warnings).toEqual([]);
  });

  it('handles LIABILITY_INTEREST_ACCRUAL via INTEREST and asset-linked/cost-fallback ADJUSTMENT plus signed LIABILITY_PRINCIPAL_PAYMENT', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '500' }),
        act({ date: D0, type: 'BUY', assetId: 'BOND', quantity: '1', unitPrice: '100' }),
        act({ date: D1, type: 'INTEREST', subtype: 'LIABILITY_INTEREST_ACCRUAL', amount: '10' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'LIABILITY_INTEREST_ACCRUAL', assetId: 'BOND', amount: '0', fee: '4' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'LIABILITY_PRINCIPAL_PAYMENT', amount: '-75' }),
      ],
      quotes: { BOND: quotes('SGD', [D0, 100], [D1, 100]) },
    });
    expect(line(r, 'asset:BOND').income.toNumber()).toBe(-4);
    expect(line(r, 'cash:SGD').income.toNumber()).toBe(-10);
    expect(line(r, 'cash:SGD').netFlows.toNumber()).toBe(-4 - 75);
    expect(r.total.externalFlows.toNumber()).toBe(-75);
    expect(r.warnings).toEqual([]);
  });

  it('separates grossIncome from feesAndTaxes across dividends, withholding tax, ADR fees, credit-card interest, and refunds', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'BUY', assetId: 'ADR', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'DIVIDEND', assetId: 'ADR', amount: '50' }),
        act({ date: D1, type: 'TAX', assetId: 'ADR', amount: '7.5' }),
        act({ date: D1, type: 'FEE', assetId: 'ADR', amount: '2.5' }),
        act({ date: D1, type: 'CREDIT', subtype: 'FEE_REFUND', assetId: 'ADR', amount: '1' }),
        act({ date: D1, type: 'TAX', amount: '4' }),
        act({ date: D1, type: 'CREDIT', subtype: 'TAX_REFUND', amount: '1' }),
        act({ date: D1, type: 'INTEREST', accountType: 'CREDIT_CARD', amount: '6' }),
      ],
      quotes: { ADR: quotes('SGD', [D0, 100], [D1, 100]) },
    });
    const adr = line(r, 'asset:ADR');
    expect(adr.grossIncome.toNumber()).toBe(50);
    expect(adr.feesAndTaxes.toNumber()).toBe(-9);
    expect(adr.income.toNumber()).toBe(41);

    const cash = line(r, 'cash:SGD');
    expect(cash.grossIncome.toNumber()).toBe(0);
    expect(cash.feesAndTaxes.toNumber()).toBe(-9);
    expect(cash.income.toNumber()).toBe(-9);

    expect(r.total.grossIncome.toNumber()).toBe(50);
    expect(r.total.feesAndTaxes.toNumber()).toBe(-18);
    expect(r.total.income.toNumber()).toBe(32);
  });

  it('classifies liability interest accruals, transfer/conversion fees, DRIP, and non-refund credits into grossIncome vs feesAndTaxes', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'BUY', assetId: 'EQ', quantity: '10', unitPrice: '100' }),
        act({ date: D1, type: 'DIVIDEND', subtype: 'DRIP', assetId: 'EQ', quantity: '1', amount: '100' }),
        act({ date: D1, type: 'TRANSFER_OUT', assetId: 'EQ', quantity: '2', fee: '3' }),
        act({ date: D1, type: 'CONVERSION_OUT', assetId: 'EQ', quantity: '2', fee: '2' }),
        act({ date: D1, type: 'INTEREST', subtype: 'LIABILITY_INTEREST_ACCRUAL', amount: '10' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'LIABILITY_INTEREST_ACCRUAL', assetId: 'EQ', amount: '0', fee: '4' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'LIABILITY_INTEREST_ACCRUAL', amount: '6' }),
        act({ date: D1, type: 'CREDIT', subtype: 'REBATE', amount: '8', isExternal: false }),
      ],
      quotes: { EQ: quotes('SGD', [D0, 100], [D1, 100]) },
    });
    const eq = line(r, 'asset:EQ');
    expect(eq.grossIncome.toNumber()).toBe(100);
    expect(eq.feesAndTaxes.toNumber()).toBe(-9); // -3 transfer fee - 2 conversion fee - 4 accrual
    expect(eq.income.toNumber()).toBe(91);

    const cash = line(r, 'cash:SGD');
    expect(cash.grossIncome.toNumber()).toBe(8);
    expect(cash.feesAndTaxes.toNumber()).toBe(-16); // -10 INTEREST accrual - 6 ADJUSTMENT accrual
    expect(cash.income.toNumber()).toBe(-8);

    expect(r.total.grossIncome.toNumber()).toBe(108);
    expect(r.total.feesAndTaxes.toNumber()).toBe(-25);
    expect(r.total.income.toNumber()).toBe(83);
  });
});

describe('daily series and per-line metrics', () => {
  it('emits cumulative daily series matching totals and per-line weight, standalone return, prices, and closed flag', () => {
    const r = run({
      end: D2,
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '10000' }),
        act({ date: D0, type: 'BUY', assetId: 'A', quantity: '60', unitPrice: '100' }),
        act({ date: D0, type: 'BUY', assetId: 'B', quantity: '100', unitPrice: '40' }),
        act({ date: D1, type: 'SELL', assetId: 'B', quantity: '100', unitPrice: '36' }),
      ],
      quotes: {
        A: quotes('SGD', [D0, 100], [D1, 105], [D2, 110]),
        B: quotes('SGD', [D0, 40], [D1, 36], [D2, 30]),
      },
    });
    expect(r.daily).toHaveLength(3);
    expect(r.daily[0].gain.toNumber()).toBe(0);
    expect(r.daily[2].priceEffect.toNumber()).toBe(r.total.priceEffect.toNumber());
    expect(r.daily[2].fxEffect.toNumber()).toBe(r.total.fxEffect.toNumber());
    expect(r.daily[2].income.toNumber()).toBe(r.total.income.toNumber());
    expect(r.daily[2].gain.toNumber()).toBe(r.total.gain.toNumber());
    expect(r.daily[2].value.toNumber()).toBe(r.total.endValue.toNumber());
    expect(r.daily[2].externalFlows.toNumber()).toBe(r.total.externalFlows.toNumber());

    const a = line(r, 'asset:A');
    const b = line(r, 'asset:B');
    expect(a.closed).toBe(false);
    expect(b.closed).toBe(true);
    expect(a.startPrice?.toNumber()).toBe(100);
    expect(a.endPrice?.toNumber()).toBe(110);
    expect(a.standaloneReturnPct?.toNumber()).toBeCloseTo((600 / 6150) * 100, 6);
    expect(b.standaloneReturnPct?.toNumber()).toBeCloseTo(-20, 6);
    const weightSum = r.lines.reduce((acc, l) => acc + l.averageWeightPct!.toNumber(), 0);
    expect(weightSum).toBeCloseTo(100, 10);

    const cash = line(r, 'cash:SGD');
    expect(cash.startPrice).toBeNull();
    expect(cash.endPrice).toBeNull();
    expect(cash.closed).toBe(false);
  });

  it('sets standaloneReturnPct to null for short or zero-average-capital lines and sums weights to 100 across late-entry assets', () => {
    const start = '2025-01-01';
    const buyDay = addDays(start, 200);
    const end = addDays(start, 210);
    const r = run({
      start,
      end,
      activities: [
        act({ date: start, type: 'DEPOSIT', amount: '10000' }),
        act({ date: start, type: 'SELL', subtype: 'SELL_TO_OPEN', assetId: 'SHORT', quantity: '10', unitPrice: '50' }),
        act({ date: buyDay, type: 'BUY', assetId: 'LATE', quantity: '10', unitPrice: '100' }),
      ],
      quotes: {
        SHORT: quotes('SGD', [start, 50], [end, 45]),
        LATE: quotes('SGD', [start, 50], [buyDay, 100], [end, 110]),
      },
    });
    expect(line(r, 'asset:SHORT').standaloneReturnPct).toBeNull();
    const weightSum = r.lines.reduce((acc, l) => acc + l.averageWeightPct!.toNumber(), 0);
    expect(weightSum).toBeCloseTo(100, 10);
    expect(r.daily).toHaveLength(211);
  });
});
