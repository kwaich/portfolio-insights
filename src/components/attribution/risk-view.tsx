import {
  Alert,
  AlertDescription,
  AlertTitle,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import { ArrowDown, ArrowUp, Info } from 'lucide-react';
import { useMemo, useState, type JSX } from 'react';
import { MIN_RISK_DAYS, computeRiskReport, type RiskGroupInput, type RiskReport, type RiskRow } from '../../lib/attribution/risk';
import type { GroupBy, RollupRow } from '../../lib/attribution/rollup';
import type { PortfolioDailyPoint } from '../../lib/attribution/types';
import { clampZero, fmtPct, fmtUnsignedPct } from '../../lib/format';
import { CorrelationMatrix } from './correlation-matrix';
import { DrawdownChart } from './drawdown-chart';
import { RiskContributionChart } from './risk-contribution-chart';
import { RiskSummaryCard } from './risk-summary-card';

const GROUP_LABELS: Record<GroupBy, string> = {
  holding: 'Holding',
  currency: 'Currency',
  account: 'Account',
  accountGroup: 'Account group',
  assetType: 'Asset type',
};

type RiskSortKey = 'label' | 'averageWeightPct' | 'riskSharePct' | 'volContributionPp' | 'standaloneVolPct' | 'riskMinusWeightPp';

function fmtPp(value: number | null | undefined, empty = '–'): string {
  if (value == null || !Number.isFinite(value)) return empty;
  return `${clampZero(value).toFixed(2).replace('-', '−')} pp`;
}

function metricMutedClass(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) || clampZero(value) === 0 ? 'text-muted-foreground' : '';
}

function riskDiffToneClass(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'text-muted-foreground';
  const clean = clampZero(value);
  if (clean > 0) return 'text-destructive';
  if (clean < 0) return 'text-success';
  return 'text-muted-foreground';
}

function sumFinite(values: (number | null)[]): number | null {
  let found = false;
  let total = 0;
  for (const v of values) {
    if (v != null && Number.isFinite(v)) {
      found = true;
      total += v;
    }
  }
  return found ? total : null;
}

export function RiskView({
  portfolioDaily,
  rollupRows,
  groupBy,
  start,
  end,
}: {
  portfolioDaily: PortfolioDailyPoint[];
  rollupRows: RollupRow[];
  groupBy: GroupBy;
  start: string;
  end: string;
}): JSX.Element {
  const groups = useMemo<RiskGroupInput[]>(
    () =>
      rollupRows.map((r) => ({
        key: r.key,
        label: r.label,
        kind: r.kind,
        currency: r.currency,
        averageWeightPct: r.averageWeightPct?.toNumber() ?? null,
        daily: r.daily,
      })),
    [rollupRows],
  );

  const riskReport = useMemo(() => computeRiskReport({ portfolioDaily, groups }), [portfolioDaily, groups]);

  if (rollupRows.length === 0) {
    return <p className="text-muted-foreground text-sm">No holdings in this period.</p>;
  }

  if (!riskReport.hasEnoughData) {
    return (
      <div className="space-y-6">
        <Alert variant="default">
          <Info className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Not enough active days</AlertTitle>
          <AlertDescription>
            Need at least {MIN_RISK_DAYS} active days to compute volatility, risk attribution, and correlations ({riskReport.obsCount}{' '}
            available).
          </AlertDescription>
        </Alert>
        {riskReport.drawdownSeries.length >= 2 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Underwater drawdown</CardTitle>
            </CardHeader>
            <CardContent>
              <DrawdownChart series={riskReport.drawdownSeries} maxDrawdownTroughDate={riskReport.maxDrawdownTroughDate} />
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <RiskSummaryCard report={riskReport} start={start} end={end} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Underwater drawdown</CardTitle>
        </CardHeader>
        <CardContent>
          <DrawdownChart series={riskReport.drawdownSeries} maxDrawdownTroughDate={riskReport.maxDrawdownTroughDate} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Risk contribution</CardTitle>
        </CardHeader>
        <CardContent>
          <RiskContributionChart rows={riskReport.rows} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Correlation matrix</CardTitle>
        </CardHeader>
        <CardContent>
          <CorrelationMatrix matrix={riskReport.correlation} riskRows={riskReport.rows} />
        </CardContent>
      </Card>

      <RiskTable report={riskReport} groupBy={groupBy} />
    </div>
  );
}

function RiskTable({ report, groupBy }: { report: RiskReport; groupBy: GroupBy }): JSX.Element {
  const [sort, setSort] = useState<{ key: RiskSortKey; desc: boolean }>({ key: 'riskSharePct', desc: true });

  const columns: { key: RiskSortKey; label: string; title?: string }[] = [
    { key: 'label', label: GROUP_LABELS[groupBy] },
    { key: 'averageWeightPct', label: 'Avg weight' },
    {
      key: 'riskSharePct',
      label: 'Risk share',
      title: 'Share of total portfolio volatility (Euler decomposition; negative values hedge risk)',
    },
    {
      key: 'volContributionPp',
      label: 'Vol contribution',
      title: 'Euler contribution to annualized portfolio volatility (sums to portfolio volatility)',
    },
    {
      key: 'standaloneVolPct',
      label: 'Standalone vol',
      title: "Annualized volatility of this group's weight-scaled portfolio return contribution (in pp), before diversification",
    },
    {
      key: 'riskMinusWeightPp',
      label: 'Risk − weight',
      title: 'Risk share minus average capital weight (positive = driving more risk than weight)',
    },
  ];

  const sortedRows = useMemo<RiskRow[]>(() => {
    const dir = sort.desc ? -1 : 1;
    return [...report.rows].sort((a, b) => {
      if (sort.key === 'label') return a.label.localeCompare(b.label) * dir;
      const x = a[sort.key];
      const y = b[sort.key];
      const xValid = x != null && Number.isFinite(x);
      const yValid = y != null && Number.isFinite(y);
      if (!xValid && !yValid) return a.label.localeCompare(b.label);
      if (!xValid) return 1;
      if (!yValid) return -1;
      return (x - y) * dir || a.label.localeCompare(b.label);
    });
  }, [report.rows, sort]);

  const totalAvgWeight = sumFinite(report.rows.map((r) => r.averageWeightPct));
  const totalRiskShare =
    report.annualizedVolatilityPct != null && report.annualizedVolatilityPct > 0 ? sumFinite(report.rows.map((r) => r.riskSharePct)) : null;
  const totalRiskMinusWeight = sumFinite(report.rows.map((r) => r.riskMinusWeightPp));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Risk breakdown</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead
                  key={c.key}
                  className={c.key === 'label' ? 'bg-card sticky left-0 z-[1] px-2.5' : 'px-2.5 text-right'}
                  aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                >
                  <button
                    type="button"
                    title={c.title}
                    className="inline-flex items-center gap-1 hover:underline"
                    onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : c.key !== 'label' }))}
                  >
                    {c.label}
                    {sort.key === c.key && (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
                  </button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedRows.map((row) => (
              <TableRow key={row.key}>
                <TableCell className="bg-card sticky left-0 z-[1] px-2.5 font-medium whitespace-nowrap">{row.label}</TableCell>
                <TableCell className={`px-2.5 text-right tabular-nums ${metricMutedClass(row.averageWeightPct)}`}>
                  {fmtUnsignedPct(row.averageWeightPct, '–')}
                </TableCell>
                <TableCell className={`px-2.5 text-right tabular-nums ${metricMutedClass(row.riskSharePct)}`}>
                  {fmtPct(row.riskSharePct, '–')}
                </TableCell>
                <TableCell className={`px-2.5 text-right tabular-nums ${metricMutedClass(row.volContributionPp)}`}>
                  {fmtPp(row.volContributionPp)}
                </TableCell>
                <TableCell className={`px-2.5 text-right tabular-nums ${metricMutedClass(row.standaloneVolPct)}`}>
                  {fmtPp(row.standaloneVolPct)}
                </TableCell>
                <TableCell className={`px-2.5 text-right tabular-nums ${riskDiffToneClass(row.riskMinusWeightPp)}`}>
                  {fmtPct(row.riskMinusWeightPp, '–')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter className="bg-muted">
            <TableRow className="font-semibold">
              <TableCell className="bg-muted sticky left-0 z-[1] px-2.5">Total</TableCell>
              <TableCell className="px-2.5 text-right tabular-nums">
                {totalAvgWeight != null && totalAvgWeight > 0 ? fmtUnsignedPct(totalAvgWeight, '–') : '–'}
              </TableCell>
              <TableCell className="px-2.5 text-right tabular-nums">
                {totalRiskShare != null ? fmtUnsignedPct(totalRiskShare, '–') : '–'}
              </TableCell>
              <TableCell className="px-2.5 text-right tabular-nums">{fmtPp(report.annualizedVolatilityPct)}</TableCell>
              <TableCell className="px-2.5 text-right tabular-nums">{fmtPp(report.sumStandaloneVolPct)}</TableCell>
              <TableCell className={`px-2.5 text-right tabular-nums ${riskDiffToneClass(totalRiskMinusWeight)}`}>
                {fmtPct(totalRiskMinusWeight, '–')}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </CardContent>
    </Card>
  );
}
