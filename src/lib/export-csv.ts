import type { AddonContext } from '@wealthfolio/addon-sdk';
import Decimal from 'decimal.js';
import type { RollupRow } from './attribution/rollup';
import type { Components } from './attribution/types';

const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[,"\n\r]/;
const ZERO = new Decimal(0);

/**
 * Neutralizes spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) and
 * applies RFC-4180 double-quote escaping when the text contains `,`, `"`, `\n`, or `\r`.
 */
export function escapeCsvText(value: string): string {
  const safe = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function fmtCsvDecimal(value: Decimal | null | undefined): string {
  if (value == null || !value.isFinite()) return '';
  const rounded = value.toDecimalPlaces(2);
  return (rounded.isZero() ? ZERO : rounded).toFixed(2);
}

export function buildAttributionCsv(
  rows: RollupRow[],
  total: Components & { averageCapital: Decimal; averageWeightPct: Decimal | null },
  baseCurrency: string,
): string {
  const headers = [
    'Holding',
    'Currency',
    `Start value (${baseCurrency})`,
    `End value (${baseCurrency})`,
    `Net flows (${baseCurrency})`,
    `Income (${baseCurrency})`,
    `Price effect (${baseCurrency})`,
    `FX effect (${baseCurrency})`,
    `Total gain (${baseCurrency})`,
    'Contribution (pp)',
    'Price (pp)',
    'FX (pp)',
    'Income (pp)',
    `Avg capital (${baseCurrency})`,
    'Avg weight (%)',
    'Return (%)',
  ].map(escapeCsvText);

  const rowLines = rows.map((r) =>
    [
      escapeCsvText(r.label),
      escapeCsvText(r.currency),
      fmtCsvDecimal(r.startValue),
      fmtCsvDecimal(r.endValue),
      fmtCsvDecimal(r.netFlows),
      fmtCsvDecimal(r.income),
      fmtCsvDecimal(r.priceEffect),
      fmtCsvDecimal(r.fxEffect),
      fmtCsvDecimal(r.gain),
      fmtCsvDecimal(r.contributionPp),
      fmtCsvDecimal(r.pricePp),
      fmtCsvDecimal(r.fxPp),
      fmtCsvDecimal(r.incomePp),
      fmtCsvDecimal(r.averageCapital),
      fmtCsvDecimal(r.averageWeightPct),
      fmtCsvDecimal(r.standaloneReturnPct),
    ].join(','),
  );

  const totalLine = [
    escapeCsvText('Total'),
    escapeCsvText(baseCurrency),
    fmtCsvDecimal(total.startValue),
    fmtCsvDecimal(total.endValue),
    fmtCsvDecimal(total.netFlows),
    fmtCsvDecimal(total.income),
    fmtCsvDecimal(total.priceEffect),
    fmtCsvDecimal(total.fxEffect),
    fmtCsvDecimal(total.gain),
    fmtCsvDecimal(total.contributionPp),
    fmtCsvDecimal(total.pricePp),
    fmtCsvDecimal(total.fxPp),
    fmtCsvDecimal(total.incomePp),
    fmtCsvDecimal(total.averageCapital),
    fmtCsvDecimal(total.averageWeightPct),
    fmtCsvDecimal(total.contributionPp),
  ].join(',');

  return [headers.join(','), ...rowLines, totalLine].join('\n');
}

export async function saveAttributionCsv(ctx: AddonContext, filename: string, csv: string): Promise<'saved' | 'copied' | 'cancelled'> {
  if (typeof ctx.api.files?.openSaveDialog === 'function') {
    try {
      const result = await ctx.api.files.openSaveDialog(csv, filename);
      if (result === false || result === null) return 'cancelled';
      return 'saved';
    } catch {
      // Fall back to clipboard copy when the host rejects or does not support openSaveDialog.
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    await navigator.clipboard.writeText(csv);
    return 'copied';
  }
  throw new Error('CSV export is unavailable: file save dialog and clipboard write are not supported in this environment.');
}
