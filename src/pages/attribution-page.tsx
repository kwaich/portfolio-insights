import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AddonContext } from '@wealthfolio/addon-sdk';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  AnimatedToggleGroup,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DatePickerWithRange,
  Page,
  PageContent,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@wealthfolio/ui';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  ReferenceLine,
  XAxis,
  YAxis,
  type ChartConfig,
} from '@wealthfolio/ui/chart';
import { format, isValid, parseISO } from 'date-fns';
import Decimal from 'decimal.js';
import { AlertTriangle, ArrowDown, ArrowUp } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { attribute } from '../lib/attribution/attribute';
import type { Components, LineResult, PricePoint } from '../lib/attribution/types';
import { calendarDay, createFxRateFetcher, loadAttributionInput, loadBase, resyncPrices } from '../lib/load';
import { isPeriod, periodRange, type Period } from '../lib/period';

const PREFS_KEY = 'ui.prefs';
const ALL = 'all';
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(s?: string): Date | undefined {
  if (!s || !ISO_DAY.test(s)) return undefined;
  const d = parseISO(s);
  return isValid(d) ? d : undefined;
}

interface Prefs {
  period: Period;
  accountId: string;
  from?: string;
  to?: string;
}
const DEFAULT_PREFS: Prefs = { period: 'YTD', accountId: ALL };

function parsePrefs(raw: string | null): { prefs: Prefs; warning?: string } {
  if (!raw) return { prefs: DEFAULT_PREFS };
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { prefs: DEFAULT_PREFS, warning: 'Saved preferences had an unexpected shape; using defaults' };
  }
  const obj = parsed as Record<string, unknown>;
  const period = isPeriod(obj.period) ? obj.period : DEFAULT_PREFS.period;
  const accountId = typeof obj.accountId === 'string' && obj.accountId.length > 0 ? obj.accountId : ALL;
  const from = typeof obj.from === 'string' && parseDay(obj.from) ? obj.from : undefined;
  const rawTo = typeof obj.to === 'string' && parseDay(obj.to) ? obj.to : undefined;
  const to = from && rawTo && from > rawTo ? undefined : rawTo;
  return { prefs: { period, accountId, from, to } };
}

const PERIODS: { value: Period; label: string }[] = [
  { value: '1M', label: '1M' },
  { value: '3M', label: '3M' },
  { value: 'YTD', label: 'YTD' },
  { value: '1Y', label: '1Y' },
  { value: 'ALL', label: 'Since inception' },
  { value: 'CUSTOM', label: 'Custom' },
];

type SortKey = 'name' | 'startValue' | 'endValue' | 'netFlows' | 'income' | 'priceEffect' | 'fxEffect' | 'gain' | 'contributionPp';
const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Holding' },
  { key: 'startValue', label: 'Start value' },
  { key: 'endValue', label: 'End value' },
  { key: 'netFlows', label: 'Net flows' },
  { key: 'income', label: 'Income' },
  { key: 'priceEffect', label: 'Price effect' },
  { key: 'fxEffect', label: 'FX effect' },
  { key: 'gain', label: 'Total gain' },
  { key: 'contributionPp', label: 'Contribution' },
];

const chartConfig = {
  price: { label: 'Price', color: 'var(--chart-1)' },
  fx: { label: 'FX', color: 'var(--chart-2)' },
  income: { label: 'Income', color: 'var(--chart-3)' },
} satisfies ChartConfig;

const pct = new Intl.NumberFormat(undefined, {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
});
const clampZero = (n: number) => (Math.abs(n) < 0.005 ? 0 : n);
/** `n` is in percent (pp); `empty` when it can't be computed. */
const fmtPct = (n: number | null | undefined, empty = 'n/a') => (n == null ? empty : pct.format(clampZero(n) / 100));
const displayNum = (d: Decimal) => (d.toDecimalPlaces(2).isZero() ? 0 : d.toNumber());
// Colour by the value as shown (2 dp), so a figure that rounds to zero stays uncoloured.
const signClass = (d: Decimal) => {
  const r = d.toDecimalPlaces(2);
  return r.gt(0) ? 'text-success' : r.lt(0) ? 'text-destructive' : '';
};

/** Muted when the value rounds to zero as displayed; otherwise coloured by sign (when `colored`). */
const toneClass = (d: Decimal, colored: boolean) => (displayNum(d) === 0 ? 'text-muted-foreground' : colored ? signClass(d) : '');
/** Same for a percentage-point figure; `null` (can't be computed) is muted too. */
const ppToneClass = (pp: Decimal | null | undefined) => (pp ? toneClass(pp, true) : 'text-muted-foreground');

/**
 * The rate in force on `day`, resolved like the engine's `fillDaily`: the latest observation on or before
 * the day, else the first one (back-fill), so the tooltip matches the figures beside it on weekends and gaps.
 */
const rateOn = (points: PricePoint[] | undefined, day: string): Decimal | null => {
  if (!points?.length) return null;
  const sorted = [...points].sort((x, y) => x.date.localeCompare(y.date));
  const p = sorted.filter((x) => x.date <= day).at(-1) ?? sorted[0];
  const d = new Decimal(p.value);
  return d.isFinite() && d.gt(0) ? d : null;
};

/**
 * The period's exchange-rate move for `currency` (units of `base` per 1 unit), read from the already-loaded
 * series, e.g. `JPY / USD: 0.00675 → 0.00612 (−9.33%)`. `null` when either end's rate is missing.
 */
export function fxMoveLabel(
  fxToBase: Record<string, PricePoint[]>,
  currency: string,
  base: string,
  start: string,
  end: string,
): string | null {
  const from = rateOn(fxToBase[currency], start);
  const to = rateOn(fxToBase[currency], end);
  if (!from || !to) return null;
  const rate = (d: Decimal) => d.toSignificantDigits(4).toFixed();
  const change = fmtPct(to.div(from).minus(1).times(100).toNumber()).replace('-', '−');
  return `${currency} / ${base}: ${rate(from)} → ${rate(to)} (${change})`;
}

const LEGEND_ORDER = ['price', 'fx', 'income'];
// Module-level so the Legend gets a stable prop (recharts re-dispatches its settings when it changes).
const legendSorter = (item: { dataKey?: unknown }) => LEGEND_ORDER.indexOf(String(item.dataKey));
const CHART_ROW_HEIGHT = 26;
const NICE_STEPS = [1, 2, 2.5, 5, 10];

/** A tight X axis: 0 and the stacked extremes rounded out to the next tick, ~5 ticks, no spare range. */
export function niceAxis(min: number, max: number) {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max) === lo ? lo + 1 : Math.max(0, max);
  const raw = (hi - lo) / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = (NICE_STEPS.find((m) => m * pow >= raw * (1 - 1e-9)) ?? 10) * pow;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const tidy = (n: number) => Number(n.toFixed(10));
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => tidy((first + i) * step));
  let decimals = 4;
  for (let d = 1; d <= 4; d++) {
    if (Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-9) {
      decimals = d;
      break;
    }
  }
  return { domain: [ticks[0], ticks[ticks.length - 1]] as [number, number], ticks, decimals };
}

function useCalendarToday(timeZone?: string): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  const dayKey = calendarDay(now, timeZone);
  return useMemo(() => parseISO(dayKey), [dayKey]);
}

function usePrefs(ctx: AddonContext) {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const prefsRef = useRef<Prefs | null>(null);
  const dirtyRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    ctx.api.storage
      .get(PREFS_KEY)
      .then((v) => {
        if (cancelled || dirtyRef.current) return;
        const { prefs: parsed, warning } = parsePrefs(v);
        if (warning) ctx.api.logger.warn(warning);
        prefsRef.current = parsed;
        setPrefs(parsed);
      })
      .catch((e) => {
        if (cancelled || dirtyRef.current) return;
        ctx.api.logger.warn(`Could not read saved preferences: ${String(e)}`);
        prefsRef.current = DEFAULT_PREFS;
        setPrefs(DEFAULT_PREFS);
      });
    return () => {
      cancelled = true;
    };
  }, [ctx]);
  const update = useCallback(
    (patch: Partial<Prefs>) => {
      dirtyRef.current = true;
      const next = { ...(prefsRef.current ?? DEFAULT_PREFS), ...patch };
      prefsRef.current = next;
      setPrefs(next);
      ctx.api.storage.set(PREFS_KEY, JSON.stringify(next)).catch((e) => ctx.api.logger.warn(`Could not save preferences: ${String(e)}`));
    },
    [ctx],
  );
  return [prefs, update] as const;
}

export function AttributionPage({ ctx }: { ctx: AddonContext }) {
  const [prefs, updatePrefs] = usePrefs(ctx);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'contributionPp', desc: true });

  // Doesn't depend on the saved period or account, so it loads alongside them and survives period changes.
  const base = useQuery({ queryKey: ['portfolio-insights', 'base'], staleTime: 5 * 60_000, queryFn: () => loadBase(ctx.api) });
  const today = useCalendarToday(base.data?.settings.timezone);

  const savedAccountId = prefs?.accountId ?? ALL;
  const effectiveAccountId =
    savedAccountId !== ALL && base.data && !base.data.accounts.some((a) => a.id === savedAccountId) ? ALL : savedAccountId;
  const savePrefs = (patch: Partial<Prefs>) =>
    updatePrefs({ ...(effectiveAccountId !== savedAccountId ? { accountId: effectiveAccountId } : {}), ...patch });
  const accountId = prefs && effectiveAccountId !== ALL ? effectiveAccountId : undefined;
  const custom = { from: parseDay(prefs?.from), to: parseDay(prefs?.to) };
  const range = prefs ? periodRange(prefs.period, today, custom) : undefined;

  const reportKey = useMemo(
    () => ['portfolio-insights', 'attribution', accountId ?? ALL, range?.start ?? 'inception', range?.end] as const,
    [accountId, range?.start, range?.end],
  );
  const queryClient = useQueryClient();
  const fxFetcher = useMemo(() => createFxRateFetcher(ctx.api, queryClient), [ctx.api, queryClient]);
  // Quote history doesn't depend on the period, so keep it across period changes. It sits under
  // the 'attribution' key so that a re-sync's invalidation marks it stale too.
  const quoteHistory = (assetId: string) =>
    queryClient.fetchQuery({
      queryKey: ['portfolio-insights', 'attribution', 'quotes', assetId],
      queryFn: () => ctx.api.quotes.getHistory(assetId),
      staleTime: 5 * 60_000,
    });
  const report = useQuery({
    queryKey: reportKey,
    enabled: !!range && !!base.data,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const loaded = await loadAttributionInput(
        ctx.api,
        base.data!,
        { accountId, start: range!.start, end: range!.end },
        quoteHistory,
        fxFetcher,
      );
      return { ...loaded, result: attribute(loaded.input) };
    },
  });

  const reportKeyRef = useRef<readonly unknown[]>(reportKey);
  const namesRef = useRef<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    reportKeyRef.current = reportKey;
  }, [reportKey]);
  useEffect(() => {
    if (report.data?.names) namesRef.current = report.data.names;
  }, [report.data]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const loadError = base.error ?? report.error;

  const resync = useMutation({
    mutationFn: async (assetId: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      await resyncPrices(ctx.api, assetId, controller.signal);
      return controller;
    },
    onSuccess: async (controller, assetId) => {
      // Resolves once active report queries have refetched, so the cache holds the new gaps.
      await queryClient.invalidateQueries({ queryKey: ['portfolio-insights', 'attribution'] });
      if (controller.signal.aborted) return;
      const fresh = queryClient.getQueryData<typeof report.data>(reportKeyRef.current);
      const line = fresh?.result.lines.find((l) => l.kind === 'asset' && l.id === assetId);
      const name = fresh?.names[assetId] ?? namesRef.current[assetId] ?? assetId;
      if (line?.gaps.length) {
        const gaps = line.gaps.map((g) => `${g.from} to ${g.to}`).join(', ');
        ctx.api.toast.warning(`${name}: still no prices from ${gaps} after re-sync. The last known price is used.`);
      } else {
        ctx.api.toast.success(`${name}: prices updated.`);
      }
    },
    onError: (e) => {
      if (e instanceof Error && e.name === 'AbortError') return;
      ctx.api.toast.error(`Price re-sync failed: ${e instanceof Error ? e.message : String(e)}`);
    },
  });

  const data = report.data;
  const nameOf = useCallback((l: LineResult) => (l.kind === 'cash' ? `Cash ${l.id}` : (data?.names[l.id] ?? l.id)), [data]);

  const rows = useMemo(() => {
    if (!data) return [];
    const dir = sort.desc ? -1 : 1;
    return [...data.result.lines].sort((a, b) => {
      if (sort.key === 'name') return nameOf(a).localeCompare(nameOf(b)) * dir;
      const x = a[sort.key];
      const y = b[sort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x.toNumber() - y.toNumber()) * dir;
    });
  }, [data, nameOf, sort]);

  const ccy = data?.result.baseCurrency ?? 'USD';
  const money = useMemo(() => new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy }), [ccy]);
  const signed = useMemo(() => new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy, signDisplay: 'exceptZero' }), [ccy]);
  // The table states the currency once in its title, so its cells are plain numbers.
  const amount = useMemo(() => new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), []);
  const signedAmount = useMemo(
    () => new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }),
    [],
  );

  const notices = data
    ? [
        ...data.excludedAccounts.map((n) => `Account "${n}" uses holdings tracking (no trade history) and is excluded.`),
        ...data.warnings,
        ...data.result.warnings,
        ...Object.entries(data.result.fxGaps).flatMap(([c, gs]) =>
          gs.map((g) => `${c} FX: no rate from ${g.from} to ${g.to} (${g.days} days).`),
        ),
      ]
    : [];
  const gapLines = data ? data.result.lines.filter((l) => l.kind === 'asset' && l.gaps.length > 0) : [];
  const unreconciled = data ? data.result.lines.filter((l) => !l.reconciled) : [];

  return (
    <Page>
      <PageHeader heading="Portfolio Insights" text="FX attribution and contribution analysis" />
      <PageContent className="space-y-6">
        <div className="flex flex-wrap items-center gap-3">
          <AnimatedToggleGroup
            aria-label="Period"
            items={PERIODS}
            value={prefs?.period ?? null}
            onValueChange={(period) => savePrefs({ period })}
            size="sm"
          />
          {prefs?.period === 'CUSTOM' && (
            <DatePickerWithRange
              date={custom}
              onDateChange={(r) =>
                savePrefs({
                  from: r?.from && isValid(r.from) ? format(r.from, 'yyyy-MM-dd') : undefined,
                  to: r?.to && isValid(r.to) ? format(r.to, 'yyyy-MM-dd') : undefined,
                })
              }
            />
          )}
          <Select value={effectiveAccountId} onValueChange={(accountId) => savePrefs({ accountId })}>
            <SelectTrigger className="w-[220px]" aria-label="Account">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All accounts</SelectItem>
              {base.data?.accounts.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {!range && prefs && (
          <p className="text-muted-foreground text-sm">
            {prefs.period === 'CUSTOM' && custom.from && custom.to
              ? 'End date must be on or after start date.'
              : 'Pick a start and end date.'}
          </p>
        )}
        {(base.isLoading || report.isLoading) && <Skeleton className="h-96 w-full" />}
        {loadError && (
          <Alert variant="destructive">
            <AlertTitle>Could not build the report</AlertTitle>
            <AlertDescription>{String(loadError instanceof Error ? loadError.message : loadError)}</AlertDescription>
          </Alert>
        )}

        {data && (
          <>
            {(unreconciled.length > 0 || !data.result.total.reconciled) && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Reconciliation failed</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-4">
                    {unreconciled.map((l) => (
                      <li key={l.key}>
                        {nameOf(l)}: price + FX + income is off by {money.format(l.residual.toNumber())}
                      </li>
                    ))}
                    {!data.result.total.reconciled && (
                      <li>
                        Portfolio total is off from (end − start − external flows) by {money.format(data.result.total.residual.toNumber())}
                      </li>
                    )}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
            {gapLines.length > 0 && (
              <Alert variant="warning">
                <details>
                  <summary className="cursor-pointer">
                    <span className="leading-none font-medium tracking-tight">
                      Missing prices ({gapLines.length} {gapLines.length === 1 ? 'holding' : 'holdings'})
                    </span>
                  </summary>
                  <AlertDescription className="mt-2">
                    <ul className="space-y-2">
                      {gapLines.map((l) => (
                        <li key={l.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>
                            {nameOf(l)}: {l.gaps.map((g) => `no price from ${g.from} to ${g.to} (${g.days} days)`).join('; ')}. The last
                            known price was used for those days.
                          </span>
                          <Button size="sm" variant="outline" disabled={resync.isPending} onClick={() => resync.mutate(l.id)}>
                            {resync.isPending && resync.variables === l.id ? 'Re-syncing…' : 'Re-sync prices'}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </details>
              </Alert>
            )}
            {notices.length > 0 && (
              <Alert variant="warning">
                <AlertTitle>Data notes</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-4">
                    {notices.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            <Summary
              total={data.result.total}
              averageCapital={data.result.averageCapital}
              twr={data.twr}
              signed={signed}
              start={data.input.start}
              end={data.input.end}
            />

            {rows.length === 0 ? (
              <p className="text-muted-foreground text-sm">No holdings in this period.</p>
            ) : (
              <>
                {data.result.total.contributionPp !== null && (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">Contribution by holding (%)</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ContributionChart lines={rows} nameOf={nameOf} />
                    </CardContent>
                  </Card>
                )}

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Holdings ({ccy})</CardTitle>
                  </CardHeader>
                  <CardContent className="overflow-x-auto p-0">
                    <TooltipProvider>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            {COLUMNS.map((c) => (
                              <TableHead
                                key={c.key}
                                className={c.key === 'name' ? 'bg-card sticky left-0 z-[1]' : 'text-right'}
                                aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                              >
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 hover:underline"
                                  onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : c.key !== 'name' }))}
                                >
                                  {c.label}
                                  {sort.key === c.key && (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
                                </button>
                              </TableHead>
                            ))}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {rows.map((l) => {
                            const foreign = l.currency !== ccy;
                            const move = foreign
                              ? fxMoveLabel(data.input.fxToBase, l.currency, ccy, data.input.start, data.input.end)
                              : null;
                            return (
                              <TableRow key={l.key}>
                                <TableCell className="bg-card sticky left-0 z-[1] font-medium whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1">
                                    {nameOf(l)}
                                    {!l.reconciled && (
                                      <AlertTriangle
                                        className="text-destructive h-4 w-4"
                                        aria-label={`Does not reconcile (off by ${money.format(l.residual.toNumber())})`}
                                      />
                                    )}
                                  </span>
                                  {move ? (
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <button
                                          type="button"
                                          className="text-muted-foreground ml-1 cursor-help text-xs underline decoration-dotted underline-offset-4"
                                        >
                                          {l.currency}
                                        </button>
                                      </TooltipTrigger>
                                      <TooltipContent className="max-w-xs">{move}</TooltipContent>
                                    </Tooltip>
                                  ) : (
                                    foreign &&
                                    l.kind === 'asset' && <span className="text-muted-foreground ml-1 text-xs">{l.currency}</span>
                                  )}
                                </TableCell>
                                <ValueCells
                                  c={l}
                                  money={amount}
                                  signed={signedAmount}
                                  notApplicable={{ price: l.kind === 'cash', income: l.kind === 'cash', fx: !foreign }}
                                />
                              </TableRow>
                            );
                          })}
                        </TableBody>
                        <TableFooter className="bg-muted">
                          <TableRow className="font-semibold">
                            <TableCell className="bg-muted sticky left-0 z-[1]">Total</TableCell>
                            <ValueCells c={data.result.total} money={amount} signed={signedAmount} />
                          </TableRow>
                        </TableFooter>
                      </Table>
                    </TooltipProvider>
                  </CardContent>
                </Card>
              </>
            )}
          </>
        )}
      </PageContent>
    </Page>
  );
}

type NotApplicable = { price?: boolean; income?: boolean; fx?: boolean };

/**
 * `notApplicable` marks components that structurally can't exist on a line (price/income on cash, FX on
 * base-currency lines). They render as a dash, but only while both the amount and its % are zero: nothing is hidden.
 */
function ValueCells({
  c,
  money,
  signed,
  notApplicable = {},
}: {
  c: Components;
  money: Intl.NumberFormat;
  signed: Intl.NumberFormat;
  notApplicable?: NotApplicable;
}) {
  const cell = (d: Decimal, f: Intl.NumberFormat, opts: { colored?: boolean; pp?: Decimal | null; na?: boolean } = {}) => {
    const { colored = false, pp, na = false } = opts;
    if (na && displayNum(d) === 0 && (!pp || displayNum(pp) === 0)) {
      return (
        <TableCell className="text-muted-foreground text-right tabular-nums">
          <span aria-hidden="true">–</span>
          <span className="sr-only">Not applicable</span>
        </TableCell>
      );
    }
    return (
      <TableCell className={`text-right tabular-nums ${toneClass(d, colored)}`}>
        {f.format(displayNum(d))}
        {pp !== undefined && <div className={`text-xs ${ppToneClass(pp)}`}>{fmtPct(pp?.toNumber(), '–')}</div>}
      </TableCell>
    );
  };
  return (
    <>
      {cell(c.startValue, money)}
      {cell(c.endValue, money)}
      {cell(c.netFlows, signed)}
      {cell(c.income, signed, { colored: true, pp: c.incomePp, na: notApplicable.income })}
      {cell(c.priceEffect, signed, { colored: true, pp: c.pricePp, na: notApplicable.price })}
      {cell(c.fxEffect, signed, { colored: true, pp: c.fxPp, na: notApplicable.fx })}
      {cell(c.gain, signed, { colored: true })}
      <TableCell className={`text-right tabular-nums ${ppToneClass(c.contributionPp)}`}>
        {fmtPct(c.contributionPp?.toNumber(), '–')}
      </TableCell>
    </>
  );
}

function Summary({
  total,
  averageCapital,
  twr,
  signed,
  start,
  end,
}: {
  total: Components;
  averageCapital: Decimal;
  twr: number | null;
  signed: Intl.NumberFormat;
  start: string;
  end: string;
}) {
  return (
    <Card>
      <CardContent className="space-y-3 p-6">
        <p className="text-lg">
          {total.fxPp
            ? `Currency moves contributed ${fmtPct(total.fxPp.toNumber())} this period.`
            : averageCapital.lt(0)
              ? 'Average portfolio value was negative during this period (for example, due to missing cash deposits), so contributions cannot be computed.'
              : 'No capital was invested during this period, so contributions cannot be computed.'}
        </p>
        <ul aria-label="Return breakdown" className="flex flex-wrap gap-x-8 gap-y-2">
          {[
            { label: 'Price', amount: total.priceEffect, pp: total.pricePp },
            { label: 'FX', amount: total.fxEffect, pp: total.fxPp },
            { label: 'Income', amount: total.income, pp: total.incomePp },
          ].map((part) => (
            <li key={part.label} className="flex items-baseline gap-2 text-sm">
              <span className="text-muted-foreground">{part.label}</span>
              <span className={`font-medium tabular-nums ${toneClass(part.amount, true)}`}>{signed.format(displayNum(part.amount))}</span>
              <span className={`text-xs tabular-nums ${ppToneClass(part.pp)}`}>{fmtPct(part.pp?.toNumber(), '–')}</span>
            </li>
          ))}
        </ul>
        <TooltipProvider>
          <div className="text-muted-foreground flex flex-wrap gap-x-8 gap-y-2 text-sm">
            <span>
              {start} → {end}
            </span>
            <span>
              Total gain{' '}
              <span className={`text-foreground font-medium ${signClass(total.gain)}`}>{signed.format(displayNum(total.gain))}</span>
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Simple return on average capital{' '}
                  <span className="text-foreground font-medium">{fmtPct(total.contributionPp?.toNumber())}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                Total gain ÷ average daily portfolio value. Money added mid-period only counts for the days it was invested, so this is what
                your money actually earned. Holdings&apos; contributions add up to it.
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Wealthfolio TWR <span className="text-foreground font-medium">{fmtPct(twr == null ? null : twr * 100)}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                Time-weighted return: daily returns compounded, so the timing and size of deposits and withdrawals have no effect. It
                differs from simple return when money moved in or out during the period.
              </TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
      </CardContent>
    </Card>
  );
}

function ContributionChart({ lines, nameOf }: { lines: LineResult[]; nameOf: (l: LineResult) => string }) {
  const data = [...lines]
    .sort((a, b) => (b.contributionPp?.toNumber() ?? 0) - (a.contributionPp?.toNumber() ?? 0))
    .map((l) => ({
      name: nameOf(l),
      price: l.pricePp?.toNumber() ?? 0,
      fx: l.fxPp?.toNumber() ?? 0,
      income: l.incomePp?.toNumber() ?? 0,
    }));
  // Bars stack positives and negatives separately, so the axis must span the largest of each.
  const stackExtent = data.reduce(
    (acc, d) => {
      const parts = [d.price, d.fx, d.income];
      return {
        min: Math.min(
          acc.min,
          parts.filter((v) => v < 0).reduce((a, v) => a + v, 0),
        ),
        max: Math.max(
          acc.max,
          parts.filter((v) => v > 0).reduce((a, v) => a + v, 0),
        ),
      };
    },
    { min: 0, max: 0 },
  );
  const { domain, ticks, decimals } = niceAxis(stackExtent.min, stackExtent.max);
  const half = 0.5 * 10 ** -decimals;
  return (
    <ChartContainer config={chartConfig} className="w-full" style={{ height: Math.max(160, data.length * CHART_ROW_HEIGHT + 60) }}>
      <BarChart data={data} layout="vertical" stackOffset="sign" margin={{ left: 8, right: 16 }}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3" />
        <XAxis
          type="number"
          domain={domain}
          ticks={ticks}
          tickFormatter={(v: number) => `${(Math.abs(v) < half ? 0 : v).toFixed(decimals)}%`}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={190}
          tickLine={false}
          axisLine={false}
          // A plain <text> instead of recharts' default tick, which wraps long labels onto two lines.
          tick={({ x, y, payload }: { x: number | string; y: number | string; payload: { value: string } }) => (
            <text x={x} y={y} dy={4} textAnchor="end" fontSize={12} className="fill-muted-foreground">
              <title>{payload.value}</title>
              {payload.value.length > 20 ? `${payload.value.slice(0, 19)}…` : payload.value}
            </text>
          )}
        />
        <ReferenceLine x={0} stroke="var(--border)" />
        <ChartTooltip
          content={
            <ChartTooltipContent
              formatter={(v, name) => (
                <div className="flex w-full justify-between gap-4">
                  <span className="text-muted-foreground">{chartConfig[name as keyof typeof chartConfig]?.label ?? name}</span>
                  <span className="font-mono tabular-nums">{clampZero(Number(v)).toFixed(2)}%</span>
                </div>
              )}
            />
          }
        />
        {/* Recharts sorts legend items alphabetically; keep the bar stack's reading order instead. */}
        <ChartLegend itemSorter={legendSorter} content={<ChartLegendContent />} />
        <Bar dataKey="price" stackId="c" fill="var(--color-price)" />
        <Bar dataKey="fx" stackId="c" fill="var(--color-fx)" />
        <Bar dataKey="income" stackId="c" fill="var(--color-income)" />
      </BarChart>
    </ChartContainer>
  );
}
