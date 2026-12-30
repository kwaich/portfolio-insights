import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import { makeAddonContext } from '../test/factories';
import { buildAttributionCsv, escapeCsvText, saveAttributionCsv } from './export-csv';

describe('export-csv', () => {
  it('RFC-4180 quotes and formula-neutralizes text cells without prefixing negative numbers', () => {
    expect(escapeCsvText('Acme, "Inc."')).toBe('"Acme, ""Inc."""');
    expect(escapeCsvText('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvText('+100')).toBe("'+100");
    expect(escapeCsvText('-foo\nbar')).toBe('"\'-foo\nbar"');
    expect(escapeCsvText('@cmd')).toBe("'@cmd");
    expect(escapeCsvText('\tcmd')).toBe("'\tcmd");
    expect(escapeCsvText('\rcmd')).toBe('"\'\rcmd"');
    expect(escapeCsvText('plain')).toBe('plain');

    const D = (n: number) => new Decimal(n);
    const csv = buildAttributionCsv(
      [
        {
          key: 'asset:X',
          id: 'X',
          kind: 'asset',
          label: '=BAD, "Co"',
          currency: 'USD',
          memberCount: 1,
          startValue: D(100),
          endValue: D(80),
          netFlows: D(0),
          income: D(0),
          grossIncome: D(0),
          feesAndTaxes: D(0),
          priceEffect: D(-20),
          fxEffect: D(0),
          gain: D(-20),
          contributionPp: D(-20),
          pricePp: D(-20),
          fxPp: D(0),
          incomePp: D(0),
          averageCapital: D(100),
          averageWeightPct: D(100),
          standaloneReturnPct: D(-20),
          closed: false,
          gaps: [],
          daily: [],
          residual: D(0),
          reconciled: true,
        },
      ],
      {
        startValue: D(100),
        endValue: D(80),
        netFlows: D(0),
        income: D(0),
        grossIncome: D(0),
        feesAndTaxes: D(0),
        priceEffect: D(-20),
        fxEffect: D(0),
        gain: D(-20),
        contributionPp: D(-20),
        pricePp: D(-20),
        fxPp: D(0),
        incomePp: D(0),
        averageCapital: D(100),
        averageWeightPct: D(100),
        residual: D(0),
        reconciled: true,
      },
      'USD',
    );
    const lines = csv.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"\'=BAD, ""Co"""');
    expect(lines[1]).toContain(',-20.00,');
    expect(lines[2]).toMatch(/^Total,USD,/);
    expect(lines[2]).toContain(',-20.00,');
  });

  it('formats null percentages as empty cells and avoids -0.00', () => {
    const D = (n: number | string) => new Decimal(n);
    const csv = buildAttributionCsv(
      [
        {
          key: 'cash:USD',
          id: 'USD',
          kind: 'cash',
          label: 'Cash USD',
          currency: 'USD',
          memberCount: 1,
          startValue: D('-0.001'),
          endValue: D(0),
          netFlows: D(0),
          income: D(0),
          grossIncome: D(0),
          feesAndTaxes: D(0),
          priceEffect: D(0),
          fxEffect: D(0),
          gain: D(0),
          contributionPp: null,
          pricePp: null,
          fxPp: null,
          incomePp: null,
          averageCapital: D(0),
          averageWeightPct: null,
          standaloneReturnPct: null,
          closed: false,
          gaps: [],
          daily: [],
          residual: D(0),
          reconciled: true,
        },
      ],
      {
        startValue: D(0),
        endValue: D(0),
        netFlows: D(0),
        income: D(0),
        grossIncome: D(0),
        feesAndTaxes: D(0),
        priceEffect: D(0),
        fxEffect: D(0),
        gain: D(0),
        contributionPp: null,
        pricePp: null,
        fxPp: null,
        incomePp: null,
        averageCapital: D(0),
        averageWeightPct: null,
        residual: D(0),
        reconciled: true,
      },
      'USD',
    );
    const lines = csv.split('\n');
    expect(lines[1]).not.toContain('-0.00');
    expect(lines[1].endsWith(',,,,,0.00,,')).toBe(true);
  });

  it('calls files.openSaveDialog and falls back to clipboard copy on error or unavailability', async () => {
    const { ctx, api } = makeAddonContext();
    expect(await saveAttributionCsv(ctx, 'report.csv', 'a,b')).toBe('saved');
    expect(api.files.openSaveDialog).toHaveBeenCalledWith('a,b', 'report.csv');

    const writeText = vi.fn().mockResolvedValue(undefined);
    const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });
    try {
      api.files.openSaveDialog.mockResolvedValueOnce(false);
      expect(await saveAttributionCsv(ctx, 'report.csv', 'a,b')).toBe('cancelled');
      expect(writeText).not.toHaveBeenCalled();

      api.files.openSaveDialog.mockResolvedValueOnce(null);
      expect(await saveAttributionCsv(ctx, 'report.csv', 'a,b')).toBe('cancelled');
      expect(writeText).not.toHaveBeenCalled();

      api.files.openSaveDialog.mockRejectedValue(new Error('denied'));
      expect(await saveAttributionCsv(ctx, 'report.csv', 'a,b')).toBe('copied');
      expect(writeText).toHaveBeenCalledWith('a,b');

      // Also falls back when files.openSaveDialog is missing (older host)
      const ctxWithoutFiles = { ...ctx, api: { ...ctx.api, files: undefined } } as unknown as typeof ctx;
      expect(await saveAttributionCsv(ctxWithoutFiles, 'report.csv', 'x,y')).toBe('copied');
      expect(writeText).toHaveBeenCalledWith('x,y');

      // Throws a clear error when neither save dialog nor clipboard is available
      Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
      await expect(saveAttributionCsv(ctx, 'report.csv', 'a,b')).rejects.toThrow(/clipboard/i);
    } finally {
      if (origNavigator) {
        Object.defineProperty(globalThis, 'navigator', origNavigator);
      }
    }
  });
});
