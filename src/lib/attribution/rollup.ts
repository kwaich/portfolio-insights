import Decimal from 'decimal.js';
import { attribute } from './attribute';
import type { AttributionInput, AttributionResult, Components, DailyPoint, Gap, LineResult } from './types';

/** Max |residual| in base currency for a reconciliation to pass. */
const TOLERANCE = new Decimal('0.01');
const ZERO = new Decimal(0);

const sum = (xs: Decimal[]) => xs.reduce((a, b) => a.plus(b), ZERO);
const pp = (x: Decimal, denom: Decimal): Decimal | null => (denom.lte(0) ? null : x.div(denom).times(100));

export const GROUP_BY_VALUES = ['holding', 'currency', 'account', 'accountGroup', 'assetType'] as const;
export type GroupBy = (typeof GROUP_BY_VALUES)[number];

export function isGroupBy(v: unknown): v is GroupBy {
  return typeof v === 'string' && (GROUP_BY_VALUES as readonly string[]).includes(v);
}

export interface RollupAccountMeta {
  id: string;
  name: string;
  group?: string | null;
}

export interface RollupAssetMeta {
  instrumentType?: string | null;
  kind?: string | null;
}

export interface RollupRow extends Components {
  key: string;
  label: string;
  kind: 'asset' | 'cash' | 'group';
  id: string;
  currency: string;
  memberCount: number;
  averageCapital: Decimal;
  averageWeightPct: Decimal | null;
  standaloneReturnPct: Decimal | null;
  closed: boolean;
  gaps: Gap[];
  daily: DailyPoint[];
  line?: LineResult;
}

const ASSET_TYPE_LABELS: Record<string, string> = {
  CASH: 'Cash',
  EQUITY: 'Equity',
  ETF: 'ETF',
  OPTION: 'Option',
  FUTURE: 'Future',
  FUND: 'Fund',
  CRYPTO: 'Crypto',
  OTHER: 'Other',
};

function assetTypeCode(line: LineResult, assetMeta: Record<string, RollupAssetMeta>): string {
  if (line.kind === 'cash') return 'CASH';
  const raw = assetMeta[line.id]?.instrumentType?.trim();
  return raw ? raw.toUpperCase() : 'OTHER';
}

function formatAssetTypeLabel(code: string): string {
  if (code in ASSET_TYPE_LABELS) return ASSET_TYPE_LABELS[code];
  const title = code
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
  return title || 'Other';
}

function commonCurrency(lines: LineResult[]): string {
  const first = lines[0].currency;
  return lines.every((l) => l.currency === first) ? first : '';
}

function sumComponents(lines: LineResult[], portfolioAvgCap: Decimal): Components {
  const startValue = sum(lines.map((l) => l.startValue));
  const endValue = sum(lines.map((l) => l.endValue));
  const netFlows = sum(lines.map((l) => l.netFlows));
  const income = sum(lines.map((l) => l.income));
  const grossIncome = sum(lines.map((l) => l.grossIncome));
  const feesAndTaxes = sum(lines.map((l) => l.feesAndTaxes));
  const priceEffect = sum(lines.map((l) => l.priceEffect));
  const fxEffect = sum(lines.map((l) => l.fxEffect));
  const gain = sum(lines.map((l) => l.gain));
  const residual = sum(lines.map((l) => l.residual));
  return {
    startValue,
    endValue,
    netFlows,
    income,
    grossIncome,
    feesAndTaxes,
    priceEffect,
    fxEffect,
    gain,
    contributionPp: pp(gain, portfolioAvgCap),
    pricePp: pp(priceEffect, portfolioAvgCap),
    fxPp: pp(fxEffect, portfolioAvgCap),
    incomePp: pp(income, portfolioAvgCap),
    residual,
    reconciled: residual.abs().lte(TOLERANCE),
  };
}

function sumDailySeries(lines: LineResult[]): DailyPoint[] {
  return lines[0].daily.map((pt, i) => ({
    date: pt.date,
    priceEffect: sum(lines.map((l) => l.daily[i].priceEffect)),
    fxEffect: sum(lines.map((l) => l.daily[i].fxEffect)),
    income: sum(lines.map((l) => l.daily[i].income)),
    gain: sum(lines.map((l) => l.daily[i].gain)),
    value: sum(lines.map((l) => l.daily[i].value)),
  }));
}

function buildLineGroupRows(
  lines: LineResult[],
  portfolioAvgCap: Decimal,
  describe: (line: LineResult) => { key: string; id: string; label: string; currency?: string },
): RollupRow[] {
  const groups = new Map<string, { key: string; id: string; label: string; currency?: string; lines: LineResult[] }>();
  for (const line of lines) {
    const desc = describe(line);
    const existing = groups.get(desc.key);
    if (existing) existing.lines.push(line);
    else groups.set(desc.key, { ...desc, lines: [line] });
  }
  return [...groups.values()].map((g) => {
    const components = sumComponents(g.lines, portfolioAvgCap);
    const averageCapital = sum(g.lines.map((l) => l.averageCapital));
    return {
      ...components,
      key: g.key,
      label: g.label,
      kind: 'group',
      id: g.id,
      currency: g.currency ?? commonCurrency(g.lines),
      memberCount: g.lines.length,
      averageCapital,
      averageWeightPct: pp(averageCapital, portfolioAvgCap),
      standaloneReturnPct: pp(components.gain, averageCapital),
      closed: g.lines.every((l) => l.closed),
      gaps: g.lines.flatMap((l) => l.gaps),
      daily: sumDailySeries(g.lines),
    };
  });
}

export function buildRollup(params: {
  groupBy: GroupBy;
  input: AttributionInput;
  result: AttributionResult;
  accounts: RollupAccountMeta[];
  assetMeta: Record<string, RollupAssetMeta>;
  nameOf: (line: LineResult) => string;
}): RollupRow[] {
  const { groupBy, input, result, accounts, assetMeta, nameOf } = params;
  const portfolioAvgCap = result.averageCapital;

  if (groupBy === 'holding') {
    return result.lines.map((line) => ({
      startValue: line.startValue,
      endValue: line.endValue,
      netFlows: line.netFlows,
      income: line.income,
      grossIncome: line.grossIncome,
      feesAndTaxes: line.feesAndTaxes,
      priceEffect: line.priceEffect,
      fxEffect: line.fxEffect,
      gain: line.gain,
      contributionPp: line.contributionPp,
      pricePp: line.pricePp,
      fxPp: line.fxPp,
      incomePp: line.incomePp,
      residual: line.residual,
      reconciled: line.reconciled,
      key: line.key,
      label: nameOf(line),
      kind: line.kind,
      id: line.id,
      currency: line.currency,
      memberCount: 1,
      averageCapital: line.averageCapital,
      averageWeightPct: line.averageWeightPct,
      standaloneReturnPct: line.standaloneReturnPct,
      closed: line.closed,
      gaps: line.gaps,
      daily: line.daily,
      line,
    }));
  }

  if (groupBy === 'currency') {
    return buildLineGroupRows(result.lines, portfolioAvgCap, (line) => ({
      key: `ccy:${line.currency}`,
      id: line.currency,
      label: line.currency,
      currency: line.currency,
    }));
  }

  if (groupBy === 'assetType') {
    return buildLineGroupRows(result.lines, portfolioAvgCap, (line) => {
      const code = assetTypeCode(line, assetMeta);
      return {
        key: `type:${code}`,
        id: code,
        label: formatAssetTypeLabel(code),
      };
    });
  }

  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const partitions = new Map<string, { key: string; id: string; label: string; activities: AttributionInput['activities'] }>();
  for (const a of input.activities) {
    let key: string;
    let id: string;
    let label: string;
    if (groupBy === 'account') {
      id = a.accountId || 'unassigned';
      key = `acct:${id}`;
      label = accountById.get(id)?.name || (a.accountId ? a.accountId : 'Unassigned');
    } else {
      const groupName = (a.accountId ? accountById.get(a.accountId)?.group?.trim() : undefined) || 'Ungrouped';
      id = groupName;
      key = `acctgrp:${groupName}`;
      label = groupName;
    }
    const existing = partitions.get(key);
    if (existing) existing.activities.push(a);
    else partitions.set(key, { key, id, label, activities: [a] });
  }

  const rows: RollupRow[] = [];
  for (const part of partitions.values()) {
    const partResult = attribute({ ...input, activities: part.activities });
    if (partResult.lines.length === 0) continue;
    const t = partResult.total;
    const partAvgCap = partResult.averageCapital;
    rows.push({
      startValue: t.startValue,
      endValue: t.endValue,
      netFlows: t.netFlows,
      income: t.income,
      grossIncome: t.grossIncome,
      feesAndTaxes: t.feesAndTaxes,
      priceEffect: t.priceEffect,
      fxEffect: t.fxEffect,
      gain: t.gain,
      contributionPp: pp(t.gain, portfolioAvgCap),
      pricePp: pp(t.priceEffect, portfolioAvgCap),
      fxPp: pp(t.fxEffect, portfolioAvgCap),
      incomePp: pp(t.income, portfolioAvgCap),
      residual: t.residual,
      reconciled: t.reconciled,
      key: part.key,
      label: part.label,
      kind: 'group',
      id: part.id,
      currency: commonCurrency(partResult.lines),
      memberCount: partResult.lines.length,
      averageCapital: partAvgCap,
      averageWeightPct: pp(partAvgCap, portfolioAvgCap),
      standaloneReturnPct: pp(t.gain, partAvgCap),
      closed: partResult.lines.every((l) => l.closed),
      gaps: partResult.lines.flatMap((l) => l.gaps),
      daily: partResult.daily,
    });
  }
  return rows;
}
