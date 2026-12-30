import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { attribute } from './attribute';
import { buildRollup, GROUP_BY_VALUES, isGroupBy } from './rollup';
import type { AttributionInput } from './types';

describe('isGroupBy', () => {
  it('accepts all supported GroupBy values and rejects anything else', () => {
    for (const v of GROUP_BY_VALUES) {
      expect(isGroupBy(v)).toBe(true);
    }
    expect(isGroupBy('sector')).toBe(false);
    expect(isGroupBy('')).toBe(false);
    expect(isGroupBy(null)).toBe(false);
    expect(isGroupBy(undefined)).toBe(false);
    expect(isGroupBy(42)).toBe(false);
    expect(isGroupBy({})).toBe(false);
  });
});

describe('buildRollup', () => {
  it('groups duplicate asset and cash currency across two accounts with a same-day transfer and preserves contribution sums', () => {
    const input: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-03',
      activities: [
        { date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '1000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'VOO', quantity: '5', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a2', type: 'DEPOSIT', amount: '1000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a2', type: 'BUY', assetId: 'VOO', quantity: '5', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-02', accountId: 'a1', type: 'TRANSFER_OUT', amount: '200', currency: 'USD' },
        { date: '2026-01-02', accountId: 'a2', type: 'TRANSFER_IN', amount: '200', currency: 'USD' },
      ],
      quotes: {
        VOO: {
          currency: 'USD',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-02', value: 105 },
            { date: '2026-01-03', value: 110 },
          ],
        },
      },
      fxToBase: {},
    };
    const result = attribute(input);
    const byAcct = buildRollup({
      groupBy: 'account',
      input,
      result,
      accounts: [
        { id: 'a1', name: 'Taxable', group: 'Brokerage' },
        { id: 'a2', name: 'IRA', group: 'Retirement' },
      ],
      assetMeta: { VOO: { instrumentType: 'ETF' } },
      nameOf: (l) => l.id,
    });
    expect(byAcct).toHaveLength(2);
    for (const row of byAcct) {
      expect(row.reconciled).toBe(true);
      expect(row.residual.abs().lte('0.01')).toBe(true);
      expect(row.kind).toBe('group');
      expect(row.currency).toBe('USD');
      expect(row.line).toBeUndefined();
    }
    expect(byAcct.map((r) => r.label)).toEqual(['Taxable', 'IRA']);
    expect(byAcct[0].netFlows.toNumber()).toBe(-200);
    expect(byAcct[1].netFlows.toNumber()).toBe(200);
    const contribSum = byAcct.reduce((s, r) => s + r.contributionPp!.toNumber(), 0);
    expect(contribSum).toBeCloseTo(result.total.contributionPp!.toNumber(), 10);

    const byCcy = buildRollup({
      groupBy: 'currency',
      input,
      result,
      accounts: [],
      assetMeta: {},
      nameOf: (l) => l.id,
    });
    expect(byCcy).toHaveLength(1);
    expect(byCcy[0].key).toBe('ccy:USD');
    expect(byCcy[0].label).toBe('USD');
    expect(byCcy[0].fxEffect.toNumber()).toBe(0);
    expect(byCcy[0].currency).toBe('USD');
    expect(byCcy[0].memberCount).toBe(2);
    expect(byCcy[0].reconciled).toBe(true);

    const byType = buildRollup({
      groupBy: 'assetType',
      input,
      result,
      accounts: [],
      assetMeta: { VOO: { instrumentType: 'ETF' } },
      nameOf: (l) => l.id,
    });
    expect(byType.map((r) => r.label).sort()).toEqual(['Cash', 'ETF']);
    for (const row of byType) expect(row.reconciled).toBe(true);
  });

  it('passes through holding rows 1:1 with nameOf, line reference, and memberCount 1', () => {
    const input: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-03',
      activities: [
        { date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '500', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'AAPL', quantity: '2', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-02', accountId: 'a1', type: 'SELL', assetId: 'AAPL', quantity: '2', unitPrice: '110', currency: 'USD' },
      ],
      quotes: {
        AAPL: {
          currency: 'USD',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-02', value: 110 },
            { date: '2026-01-03', value: 112 },
          ],
        },
      },
      fxToBase: {},
    };
    const result = attribute(input);
    const rows = buildRollup({
      groupBy: 'holding',
      input,
      result,
      accounts: [{ id: 'a1', name: 'Main' }],
      assetMeta: { AAPL: { instrumentType: 'EQUITY' } },
      nameOf: (l) => (l.kind === 'cash' ? `${l.currency} Cash` : `Stock ${l.id}`),
    });
    expect(rows).toHaveLength(result.lines.length);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const line = result.lines[i];
      expect(row.line).toBe(line);
      expect(row.memberCount).toBe(1);
      expect(row.key).toBe(line.key);
      expect(row.kind).toBe(line.kind);
      expect(row.id).toBe(line.id);
      expect(row.currency).toBe(line.currency);
      expect(row.closed).toBe(line.closed);
      expect(row.gain.eq(line.gain)).toBe(true);
      expect(row.reconciled).toBe(true);
      expect(row.label).toBe(line.kind === 'cash' ? 'USD Cash' : 'Stock AAPL');
    }
    expect(rows.find((r) => r.id === 'AAPL')?.closed).toBe(true);
  });

  it('aggregates multi-currency income, fees/taxes, FX, weights, and gaps by currency', () => {
    const input: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-10',
      activities: [
        { date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '1000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '1000', currency: 'EUR' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'EWG', quantity: '5', unitPrice: '100', currency: 'EUR' },
        { date: '2026-01-05', accountId: 'a1', type: 'DIVIDEND', assetId: 'EWG', amount: '20', currency: 'EUR' },
        { date: '2026-01-05', accountId: 'a1', type: 'TAX', assetId: 'EWG', amount: '3', currency: 'EUR' },
        { date: '2026-01-06', accountId: 'a1', type: 'INTEREST', amount: '5', currency: 'USD' },
        { date: '2026-01-06', accountId: 'a1', type: 'FEE', amount: '1', currency: 'USD' },
      ],
      quotes: {
        EWG: {
          currency: 'EUR',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-10', value: 108 },
          ],
        },
      },
      fxToBase: {
        EUR: [
          { date: '2026-01-01', value: 1.1 },
          { date: '2026-01-10', value: 1.2 },
        ],
      },
    };
    const result = attribute(input);
    const byCcy = buildRollup({
      groupBy: 'currency',
      input,
      result,
      accounts: [{ id: 'a1', name: 'Global' }],
      assetMeta: { EWG: { instrumentType: 'ETF' } },
      nameOf: (l) => l.id,
    });
    expect(byCcy).toHaveLength(2);
    const usd = byCcy.find((r) => r.id === 'USD')!;
    const eur = byCcy.find((r) => r.id === 'EUR')!;

    expect(usd.key).toBe('ccy:USD');
    expect(usd.currency).toBe('USD');
    expect(usd.fxEffect.isZero()).toBe(true);
    expect(usd.grossIncome.toNumber()).toBeCloseTo(5, 10);
    expect(usd.feesAndTaxes.toNumber()).toBeCloseTo(-1, 10);
    expect(usd.income.toNumber()).toBeCloseTo(4, 10);
    expect(usd.gaps).toHaveLength(0);

    expect(eur.key).toBe('ccy:EUR');
    expect(eur.currency).toBe('EUR');
    expect(eur.fxEffect.gt(0)).toBe(true);
    expect(eur.grossIncome.toNumber()).toBeGreaterThan(20);
    expect(eur.feesAndTaxes.toNumber()).toBeLessThan(-3);
    expect(eur.memberCount).toBe(2);
    expect(eur.gaps.length).toBeGreaterThan(0);

    const sumGain = byCcy.reduce((s, r) => s.plus(r.gain), new Decimal(0));
    const sumGross = byCcy.reduce((s, r) => s.plus(r.grossIncome), new Decimal(0));
    const sumFees = byCcy.reduce((s, r) => s.plus(r.feesAndTaxes), new Decimal(0));
    const sumWeight = byCcy.reduce((s, r) => s.plus(r.averageWeightPct!), new Decimal(0));
    const sumContrib = byCcy.reduce((s, r) => s.plus(r.contributionPp!), new Decimal(0));
    const sumPricePp = byCcy.reduce((s, r) => s.plus(r.pricePp!), new Decimal(0));
    const sumFxPp = byCcy.reduce((s, r) => s.plus(r.fxPp!), new Decimal(0));
    const sumIncomePp = byCcy.reduce((s, r) => s.plus(r.incomePp!), new Decimal(0));

    expect(sumGain.toNumber()).toBeCloseTo(result.total.gain.toNumber(), 10);
    expect(sumGross.toNumber()).toBeCloseTo(result.total.grossIncome.toNumber(), 10);
    expect(sumFees.toNumber()).toBeCloseTo(result.total.feesAndTaxes.toNumber(), 10);
    expect(sumWeight.toNumber()).toBeCloseTo(100, 10);
    expect(sumContrib.toNumber()).toBeCloseTo(result.total.contributionPp!.toNumber(), 10);
    expect(sumPricePp.toNumber()).toBeCloseTo(result.total.pricePp!.toNumber(), 10);
    expect(sumFxPp.toNumber()).toBeCloseTo(result.total.fxPp!.toNumber(), 10);
    expect(sumIncomePp.toNumber()).toBeCloseTo(result.total.incomePp!.toNumber(), 10);
    for (const row of byCcy) {
      expect(row.reconciled).toBe(true);
      expect(row.residual.abs().lte('0.01')).toBe(true);
      expect(row.standaloneReturnPct!.toNumber()).toBeCloseTo(row.gain.div(row.averageCapital).times(100).toNumber(), 10);
    }
  });

  it('formats all known, title-cased, blank, and missing assetType labels and handles mixed currencies', () => {
    const input: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-03',
      activities: [
        { date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '10000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '1000', currency: 'EUR' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'EQ1', quantity: '1', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'ETF1', quantity: '1', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'ETF2', quantity: '1', unitPrice: '100', currency: 'EUR' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'OPT1', quantity: '1', unitPrice: '10', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'FUT1', quantity: '1', unitPrice: '50', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'FND1', quantity: '1', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'CRY1', quantity: '1', unitPrice: '200', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'BND1', quantity: '1', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'OTH1', quantity: '1', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'BLK1', quantity: '1', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'PUN1', quantity: '1', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-02', accountId: 'a1', type: 'SELL', assetId: 'OPT1', quantity: '1', unitPrice: '12', currency: 'USD' },
      ],
      quotes: Object.fromEntries(
        ['EQ1', 'ETF1', 'OPT1', 'FUT1', 'FND1', 'CRY1', 'BND1', 'OTH1', 'BLK1', 'PUN1'].map((id) => [
          id,
          {
            currency: 'USD',
            points: [
              { date: '2026-01-01', value: 100 },
              { date: '2026-01-03', value: 105 },
            ],
          },
        ]),
      ),
      fxToBase: {
        EUR: [
          { date: '2026-01-01', value: 1.1 },
          { date: '2026-01-03', value: 1.12 },
        ],
      },
    };
    input.quotes.ETF2 = {
      currency: 'EUR',
      points: [
        { date: '2026-01-01', value: 100 },
        { date: '2026-01-03', value: 102 },
      ],
    };

    const result = attribute(input);
    const byType = buildRollup({
      groupBy: 'assetType',
      input,
      result,
      accounts: [],
      assetMeta: {
        EQ1: { instrumentType: ' equity ' },
        ETF1: { instrumentType: 'ETF' },
        ETF2: { instrumentType: 'etf' },
        OPT1: { instrumentType: 'OPTION' },
        FUT1: { instrumentType: 'FUTURE' },
        FND1: { instrumentType: 'FUND' },
        CRY1: { instrumentType: 'CRYPTO' },
        BND1: { instrumentType: 'FIXED_INCOME' },
        BLK1: { instrumentType: '   ' },
        PUN1: { instrumentType: '___' },
      },
      nameOf: (l) => l.id,
    });

    const labelMap = new Map(byType.map((r) => [r.id, r]));
    expect(labelMap.get('CASH')?.label).toBe('Cash');
    expect(labelMap.get('EQUITY')?.label).toBe('Equity');
    expect(labelMap.get('ETF')?.label).toBe('ETF');
    expect(labelMap.get('OPTION')?.label).toBe('Option');
    expect(labelMap.get('FUTURE')?.label).toBe('Future');
    expect(labelMap.get('FUND')?.label).toBe('Fund');
    expect(labelMap.get('CRYPTO')?.label).toBe('Crypto');
    expect(labelMap.get('FIXED_INCOME')?.label).toBe('Fixed Income');
    expect(labelMap.get('OTHER')?.label).toBe('Other');
    expect(labelMap.get('___')?.label).toBe('Other');

    // Mixed-currency groups expose empty currency so FX is not misread as base-currency-only.
    expect(labelMap.get('ETF')?.currency).toBe('');
    expect(labelMap.get('ETF')?.memberCount).toBe(2);
    expect(labelMap.get('CASH')?.currency).toBe('');
    expect(labelMap.get('EQUITY')?.currency).toBe('USD');
    expect(labelMap.get('OTHER')?.memberCount).toBe(2);
    expect(labelMap.get('OPTION')?.closed).toBe(true);
    expect(labelMap.get('EQUITY')?.closed).toBe(false);

    const contribSum = byType.reduce((s, r) => s + r.contributionPp!.toNumber(), 0);
    expect(contribSum).toBeCloseTo(result.total.contributionPp!.toNumber(), 10);
    for (const row of byType) expect(row.reconciled).toBe(true);
  });

  it('groups accountGroup with trimmed names and Ungrouped fallback, and skips empty account partitions', () => {
    const input: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-05',
      end: '2026-01-08',
      activities: [
        // Closed before start: produces an empty partition during start..end.
        { date: '2026-01-01', accountId: 'empty', type: 'DEPOSIT', amount: '100', currency: 'USD' },
        { date: '2026-01-02', accountId: 'empty', type: 'WITHDRAWAL', amount: '100', currency: 'USD' },
        // Two accounts sharing a trimmed group.
        { date: '2026-01-05', accountId: 'a1', type: 'DEPOSIT', amount: '500', currency: 'USD' },
        { date: '2026-01-05', accountId: 'a2', type: 'DEPOSIT', amount: '500', currency: 'EUR' },
        // Account with blank group -> Ungrouped.
        { date: '2026-01-05', accountId: 'a3', type: 'DEPOSIT', amount: '200', currency: 'USD' },
        // Account id not present in accounts list -> Ungrouped in accountGroup, id fallback in account.
        { date: '2026-01-05', accountId: 'orphan', type: 'DEPOSIT', amount: '100', currency: 'USD' },
        // Activity without accountId -> Unassigned in account, Ungrouped in accountGroup.
        { date: '2026-01-05', type: 'DEPOSIT', amount: '50', currency: 'USD' },
        { date: '2026-01-07', accountId: 'a1', type: 'INTEREST', amount: '10', currency: 'USD' },
        { date: '2026-01-07', accountId: 'a2', type: 'INTEREST', amount: '5', currency: 'EUR' },
      ],
      quotes: {},
      fxToBase: {
        EUR: [
          { date: '2026-01-05', value: 1.1 },
          { date: '2026-01-08', value: 1.15 },
        ],
      },
    };
    const result = attribute(input);
    const accounts = [
      { id: 'empty', name: 'Old', group: 'Archive' },
      { id: 'a1', name: 'IRA', group: ' Retirement ' },
      { id: 'a2', name: 'Roth', group: 'Retirement' },
      { id: 'a3', name: 'Checking', group: '   ' },
    ];

    const byGroup = buildRollup({
      groupBy: 'accountGroup',
      input,
      result,
      accounts,
      assetMeta: {},
      nameOf: (l) => l.id,
    });
    expect(byGroup.map((r) => r.label)).toEqual(['Retirement', 'Ungrouped']);
    const retirement = byGroup.find((r) => r.id === 'Retirement')!;
    const ungrouped = byGroup.find((r) => r.id === 'Ungrouped')!;
    expect(retirement.key).toBe('acctgrp:Retirement');
    expect(retirement.currency).toBe('');
    expect(retirement.memberCount).toBe(2);
    expect(ungrouped.key).toBe('acctgrp:Ungrouped');
    expect(ungrouped.currency).toBe('USD');
    expect(byGroup.reduce((s, r) => s + r.contributionPp!.toNumber(), 0)).toBeCloseTo(result.total.contributionPp!.toNumber(), 10);
    for (const row of byGroup) expect(row.reconciled).toBe(true);

    const byAcct = buildRollup({
      groupBy: 'account',
      input,
      result,
      accounts,
      assetMeta: {},
      nameOf: (l) => l.id,
    });
    expect(byAcct.map((r) => r.label)).toEqual(['IRA', 'Roth', 'Checking', 'orphan', 'Unassigned']);
    expect(byAcct.find((r) => r.id === 'unassigned')?.key).toBe('acct:unassigned');
    for (const row of byAcct) expect(row.reconciled).toBe(true);
  });

  it('returns null percentages when portfolio or partition averageCapital is zero or negative', () => {
    // Same-day single-date range -> averageCapital is 0 everywhere.
    const zeroInput: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-01',
      activities: [{ date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '100', currency: 'USD' }],
      quotes: {},
      fxToBase: {},
    };
    const zeroResult = attribute(zeroInput);
    for (const groupBy of GROUP_BY_VALUES) {
      const rows = buildRollup({
        groupBy,
        input: zeroInput,
        result: zeroResult,
        accounts: [{ id: 'a1', name: 'Main', group: 'Core' }],
        assetMeta: {},
        nameOf: (l) => l.id,
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].contributionPp).toBeNull();
      expect(rows[0].pricePp).toBeNull();
      expect(rows[0].fxPp).toBeNull();
      expect(rows[0].incomePp).toBeNull();
      expect(rows[0].averageWeightPct).toBeNull();
      expect(rows[0].standaloneReturnPct).toBeNull();
      expect(rows[0].reconciled).toBe(true);
    }

    // Positive portfolio averageCapital, one negative-balance account partition (margin debt).
    const mixedInput: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-03',
      activities: [
        { date: '2026-01-01', accountId: 'pos', type: 'DEPOSIT', amount: '1000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'neg', type: 'WITHDRAWAL', amount: '200', currency: 'USD' },
        { date: '2026-01-02', accountId: 'pos', type: 'INTEREST', amount: '10', currency: 'USD' },
        { date: '2026-01-02', accountId: 'neg', type: 'FEE', amount: '5', currency: 'USD' },
      ],
      quotes: {},
      fxToBase: {},
    };
    const mixedResult = attribute(mixedInput);
    expect(mixedResult.averageCapital.gt(0)).toBe(true);
    const byAcct = buildRollup({
      groupBy: 'account',
      input: mixedInput,
      result: mixedResult,
      accounts: [
        { id: 'pos', name: 'Positive' },
        { id: 'neg', name: 'Margin' },
      ],
      assetMeta: {},
      nameOf: (l) => l.id,
    });
    const margin = byAcct.find((r) => r.id === 'neg')!;
    expect(margin.averageCapital.lt(0)).toBe(true);
    expect(margin.standaloneReturnPct).toBeNull();
    expect(margin.contributionPp).not.toBeNull();
    expect(margin.averageWeightPct!.lt(0)).toBe(true);
    expect(margin.reconciled).toBe(true);
    expect(byAcct.reduce((s, r) => s + r.contributionPp!.toNumber(), 0)).toBeCloseTo(mixedResult.total.contributionPp!.toNumber(), 10);
  });

  it('attaches aligned daily series summing to portfolio daily gain across all 5 GroupBy modes', () => {
    const input: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-05',
      activities: [
        { date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '2000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'VOO', quantity: '5', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a2', type: 'DEPOSIT', amount: '1000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a2', type: 'BUY', assetId: 'VOO', quantity: '5', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a2', type: 'DEPOSIT', amount: '1000', currency: 'EUR' },
        { date: '2026-01-01', accountId: 'a2', type: 'BUY', assetId: 'EWG', quantity: '4', unitPrice: '100', currency: 'EUR' },
        // Same-day inter-account transfer
        { date: '2026-01-02', accountId: 'a1', type: 'TRANSFER_OUT', amount: '300', currency: 'USD' },
        { date: '2026-01-02', accountId: 'a2', type: 'TRANSFER_IN', amount: '300', currency: 'USD' },
        { date: '2026-01-03', accountId: 'a1', type: 'DIVIDEND', assetId: 'VOO', amount: '15', currency: 'USD' },
        { date: '2026-01-04', accountId: 'a2', type: 'INTEREST', amount: '4', currency: 'EUR' },
      ],
      quotes: {
        VOO: {
          currency: 'USD',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-02', value: 104 },
            { date: '2026-01-03', value: 102 },
            { date: '2026-01-04', value: 106 },
            { date: '2026-01-05', value: 108 },
          ],
        },
        EWG: {
          currency: 'EUR',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-02', value: 98 },
            { date: '2026-01-03', value: 101 },
            { date: '2026-01-04', value: 103 },
            { date: '2026-01-05', value: 105 },
          ],
        },
      },
      fxToBase: {
        EUR: [
          { date: '2026-01-01', value: 1.1 },
          { date: '2026-01-02', value: 1.12 },
          { date: '2026-01-03', value: 1.09 },
          { date: '2026-01-04', value: 1.11 },
          { date: '2026-01-05', value: 1.13 },
        ],
      },
    };
    const result = attribute(input);
    const expectedDates = result.daily.map((d) => d.date);
    const accounts = [
      { id: 'a1', name: 'Taxable', group: 'Brokerage' },
      { id: 'a2', name: 'IRA', group: 'Retirement' },
    ];
    const assetMeta = {
      VOO: { instrumentType: 'ETF' },
      EWG: { instrumentType: 'ETF' },
    };

    for (const groupBy of GROUP_BY_VALUES) {
      const rows = buildRollup({
        groupBy,
        input,
        result,
        accounts,
        assetMeta,
        nameOf: (l) => l.id,
      });
      expect(rows.length).toBeGreaterThan(0);

      for (const row of rows) {
        expect(row.daily).toHaveLength(result.daily.length);
        expect(row.daily.map((d) => d.date)).toEqual(expectedDates);
        if (groupBy === 'holding') {
          expect(row.daily).toBe(row.line!.daily);
        }
      }

      for (let i = 0; i < result.daily.length; i++) {
        const gainSum = rows.reduce((s, r) => s.plus(r.daily[i].gain), new Decimal(0));
        expect(gainSum.minus(result.daily[i].gain).abs().lte('0.0001')).toBe(true);
      }

      // Verify grouped daily fields match row summary totals at the final day
      const lastIdx = result.daily.length - 1;
      for (const row of rows) {
        const last = row.daily[lastIdx];
        expect(last.priceEffect.minus(row.priceEffect).abs().lte('0.0001')).toBe(true);
        expect(last.fxEffect.minus(row.fxEffect).abs().lte('0.0001')).toBe(true);
        expect(last.income.minus(row.income).abs().lte('0.0001')).toBe(true);
        expect(last.gain.minus(row.gain).abs().lte('0.0001')).toBe(true);
        expect(last.value.minus(row.endValue).abs().lte('0.0001')).toBe(true);
      }
    }
  });
});
