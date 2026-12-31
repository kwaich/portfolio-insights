import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AddonContext } from '@wealthfolio/addon-sdk';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  AnimatedToggleGroup,
  Badge,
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
  Switch,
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
  useBalancePrivacy,
} from '@wealthfolio/ui';
import { format, isValid, parseISO } from 'date-fns';
import Decimal from 'decimal.js';
import { AlertTriangle, ArrowDown, ArrowUp, Info, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AccountFilter } from '../components/attribution/account-filter';
import { ContributionChart } from '../components/attribution/contribution-chart';
import { CumulativeChart } from '../components/attribution/cumulative-chart';
import { HoldingDrawer } from '../components/attribution/holding-drawer';
import { RiskView } from '../components/attribution/risk-view';
import { SummaryCard } from '../components/attribution/summary-card';
import { TableToolbar } from '../components/attribution/table-toolbar';
import { attribute } from '../lib/attribution/attribute';
import { buildRollup, isGroupBy, type GroupBy } from '../lib/attribution/rollup';
import type { Components, LineResult } from '../lib/attribution/types';
import { buildAttributionCsv, saveAttributionCsv } from '../lib/export-csv';
import { buildFxMoveMap, displayNum, fmtPct, fmtUnsignedPct, fxMoveLabel, niceAxis, ppToneClass, toneClass } from '../lib/format';
import { calendarDay, createFxRateFetcher, loadAttributionInput, loadBase, resyncPrices, subscribePortfolioUpdates } from '../lib/load';
import { PERIOD_VALUES, availableYears, isPeriod, periodRange, type Period } from '../lib/period';

export { fxMoveLabel, niceAxis };

const PREFS_KEY = 'ui.prefs';
const ALL = 'all';
const MASK = '••••';
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HUNDRED = new Decimal(100);

type ViewMode = 'attribution' | 'risk';
const isViewMode = (v: unknown): v is ViewMode => v === 'attribution' || v === 'risk';

const REPORT_VIEWS: { value: ViewMode; label: string }[] = [
  { value: 'attribution', label: 'Attribution' },
  { value: 'risk', label: 'Risk' },
];

type ChartView = 'bars' | 'cumulative';
const isChartView = (v: unknown): v is ChartView => v === 'bars' || v === 'cumulative';

const CHART_VIEWS: { value: ChartView; label: string }[] = [
  { value: 'bars', label: 'By holding' },
  { value: 'cumulative', label: 'Over time' },
];

const GROUP_BY_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: 'holding', label: 'Holding' },
  { value: 'currency', label: 'Currency' },
  { value: 'account', label: 'Account' },
  { value: 'accountGroup', label: 'Account group' },
  { value: 'assetType', label: 'Asset type' },
];

function parseDay(s?: string): Date | undefined {
  if (!s || !ISO_DAY.test(s)) return undefined;
  const d = parseISO(s);
  return isValid(d) ? d : undefined;
}

interface Prefs {
  period: Period;
  accountIds: string[];
  from?: string;
  to?: string;
  groupBy: GroupBy;
  chartView: ChartView;
  viewMode: ViewMode;
  includeHoldingsAccounts?: boolean;
}
const DEFAULT_PREFS: Prefs = {
  period: 'YTD',
  accountIds: [],
  groupBy: 'holding',
  chartView: 'bars',
  viewMode: 'attribution',
  includeHoldingsAccounts: false,
};

function parsePrefs(raw: string | null): { prefs: Prefs; warning?: string } {
  if (!raw) return { prefs: DEFAULT_PREFS };
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { prefs: DEFAULT_PREFS, warning: 'Saved preferences had an unexpected shape; using defaults' };
  }
  const obj = parsed as Record<string, unknown>;
  const period = isPeriod(obj.period) ? obj.period : DEFAULT_PREFS.period;
  let accountIds: string[] = [];
  if (Array.isArray(obj.accountIds)) {
    accountIds = [...new Set(obj.accountIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id !== ALL))];
  } else if (typeof obj.accountId === 'string' && obj.accountId.length > 0 && obj.accountId !== ALL) {
    accountIds = [obj.accountId];
  }
  const from = typeof obj.from === 'string' && parseDay(obj.from) ? obj.from : undefined;
  const rawTo = typeof obj.to === 'string' && parseDay(obj.to) ? obj.to : undefined;
  const to = from && rawTo && from > rawTo ? undefined : rawTo;
  const groupBy = isGroupBy(obj.groupBy) ? obj.groupBy : DEFAULT_PREFS.groupBy;
  const chartView = isChartView(obj.chartView) ? obj.chartView : DEFAULT_PREFS.chartView;
  const viewMode = isViewMode(obj.viewMode) ? obj.viewMode : DEFAULT_PREFS.viewMode;
  const includeHoldingsAccounts =
    typeof obj.includeHoldingsAccounts === 'boolean' ? obj.includeHoldingsAccounts : DEFAULT_PREFS.includeHoldingsAccounts;
  return { prefs: { period, accountIds, from, to, groupBy, chartView, viewMode, includeHoldingsAccounts } };
}

const PERIOD_LABELS: Record<(typeof PERIOD_VALUES)[number], string> = {
  '1M': '1M',
  '3M': '3M',
  '6M': '6M',
  YTD: 'YTD',
  '1Y': '1Y',
  '5Y': '5Y',
  ALL: 'Since inception',
  CUSTOM: 'Custom',
};
const PERIODS: { value: (typeof PERIOD_VALUES)[number]; label: string }[] = PERIOD_VALUES.map((value) => ({
  value,
  label: PERIOD_LABELS[value],
}));

type SortKey =
  | 'name'
  | 'startValue'
  | 'endValue'
  | 'netFlows'
  | 'income'
  | 'priceEffect'
  | 'fxEffect'
  | 'gain'
  | 'contributionPp'
  | 'averageWeightPct'
  | 'standaloneReturnPct';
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
  { key: 'averageWeightPct', label: 'Avg weight' },
  { key: 'standaloneReturnPct', label: 'Return' },
];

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
  const { isBalanceHidden } = useBalancePrivacy();
  const [prefs, updatePrefs] = usePrefs(ctx);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'contributionPp', desc: true });
  const [selection, setSelection] = useState<{ key: string; scope: string } | null>(null);
  const [search, setSearch] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState(ALL);
  const [hideCash, setHideCash] = useState(false);
  const [hideClosed, setHideClosed] = useState(false);

  // Doesn't depend on the saved period or account, so it loads alongside them and survives period changes.
  const base = useQuery({ queryKey: ['portfolio-insights', 'base'], staleTime: 5 * 60_000, queryFn: () => loadBase(ctx.api) });
  const today = useCalendarToday(base.data?.settings.timezone);

  const savedAccountIds = useMemo(() => prefs?.accountIds ?? [], [prefs?.accountIds]);
  const effectiveAccountIds = useMemo(() => {
    if (!base.data || savedAccountIds.length === 0) return savedAccountIds;
    const valid = new Set(base.data.accounts.map((a) => a.id));
    const filtered = savedAccountIds.filter((id) => valid.has(id));
    return filtered.length === savedAccountIds.length ? savedAccountIds : filtered;
  }, [base.data, savedAccountIds]);
  const savePrefs = (patch: Partial<Prefs>) => {
    if (Object.keys(patch).some((k) => k !== 'chartView')) setSelection(null);
    updatePrefs({ ...(effectiveAccountIds !== savedAccountIds ? { accountIds: effectiveAccountIds } : {}), ...patch });
  };
  const scopeAccountIds = useMemo(
    () => (prefs && effectiveAccountIds.length > 0 ? effectiveAccountIds : undefined),
    [prefs, effectiveAccountIds],
  );
  const accountScopeKey = useMemo(() => (scopeAccountIds ? [...scopeAccountIds].sort().join(',') : ALL), [scopeAccountIds]);
  const groupBy: GroupBy = prefs?.groupBy ?? DEFAULT_PREFS.groupBy;
  const chartView: ChartView = prefs?.chartView ?? DEFAULT_PREFS.chartView;
  const viewMode: ViewMode = prefs?.viewMode ?? DEFAULT_PREFS.viewMode;
  const includeHoldingsAccounts = prefs?.includeHoldingsAccounts === true;
  const includeHoldingsId = useId();
  const hasHoldingsAccounts = base.data?.accounts.some((a) => a.trackingMode === 'HOLDINGS') ?? false;
  const custom = { from: parseDay(prefs?.from), to: parseDay(prefs?.to) };
  const range = prefs ? periodRange(prefs.period, today, custom) : undefined;

  const firstActivityDay = useMemo(() => {
    const activities = base.data?.activities;
    if (!activities || activities.length === 0) return undefined;
    const tz = base.data?.settings.timezone;
    let earliest: string | undefined;
    for (const a of activities) {
      const d = calendarDay(a.date, tz);
      if (!earliest || d < earliest) earliest = d;
    }
    return earliest;
  }, [base.data?.activities, base.data?.settings.timezone]);
  const years = useMemo(() => availableYears(firstActivityDay, today), [firstActivityDay, today]);

  const reportKey = useMemo(
    () =>
      [
        'portfolio-insights',
        'attribution',
        accountScopeKey,
        range?.start ?? 'inception',
        range?.end,
        includeHoldingsAccounts ? 'with-holdings' : 'tx-only',
      ] as const,
    [accountScopeKey, range?.start, range?.end, includeHoldingsAccounts],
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
        { accountIds: scopeAccountIds, start: range!.start, end: range!.end, includeHoldingsAccounts },
        quoteHistory,
        fxFetcher,
      );
      return { ...loaded, result: attribute(loaded.input) };
    },
  });

  const reportKeyRef = useRef<readonly unknown[]>(reportKey);
  const namesRef = useRef<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);
  const syncingRef = useRef(false);
  const activeSyncsRef = useRef(0);
  useEffect(() => {
    reportKeyRef.current = reportKey;
  }, [reportKey]);
  useEffect(() => {
    if (report.data?.names) namesRef.current = report.data.names;
  }, [report.data]);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(
    () =>
      subscribePortfolioUpdates(
        ctx.api,
        () => {
          void queryClient.invalidateQueries({ queryKey: ['portfolio-insights'] });
        },
        () => syncingRef.current,
      ),
    [ctx.api, queryClient],
  );

  const loadError = base.error ?? report.error;

  const resync = useMutation({
    mutationFn: async (assetIds: string[]) => {
      activeSyncsRef.current += 1;
      syncingRef.current = true;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      await resyncPrices(ctx.api, assetIds, controller.signal);
      return controller;
    },
    onSuccess: async (controller, assetIds) => {
      // Resolves once active report queries have refetched, so the cache holds the new gaps.
      await queryClient.invalidateQueries({ queryKey: ['portfolio-insights', 'attribution'] });
      if (controller.signal.aborted) return;
      const fresh = queryClient.getQueryData<typeof report.data>(reportKeyRef.current);
      const uniqueIds = [...new Set(assetIds)];
      if (uniqueIds.length === 1) {
        const assetId = uniqueIds[0];
        const line = fresh?.result.lines.find((l) => l.kind === 'asset' && l.id === assetId);
        const name = fresh?.names[assetId] ?? namesRef.current[assetId] ?? assetId;
        if (line?.gaps.length) {
          const gaps = line.gaps.map((g) => `${g.from} to ${g.to}`).join(', ');
          ctx.api.toast.warning(`${name}: still no prices from ${gaps} after re-sync. The last known price is used.`);
        } else {
          ctx.api.toast.success(`${name}: prices updated.`);
        }
        return;
      }
      const stillGapped = uniqueIds.filter((id) => fresh?.result.lines.some((l) => l.kind === 'asset' && l.id === id && l.gaps.length > 0));
      if (stillGapped.length > 0) {
        ctx.api.toast.warning(
          `${stillGapped.length} of ${uniqueIds.length} holdings still have missing prices after re-sync. The last known price is used.`,
        );
      } else {
        ctx.api.toast.success(`Prices updated for ${uniqueIds.length} holdings.`);
      }
    },
    onError: (e) => {
      if (e instanceof Error && e.name === 'AbortError') return;
      ctx.api.toast.error(`Price re-sync failed: ${e instanceof Error ? e.message : String(e)}`);
    },
    onSettled: () => {
      activeSyncsRef.current = Math.max(0, activeSyncsRef.current - 1);
      syncingRef.current = activeSyncsRef.current > 0;
    },
  });

  const data = report.data;
  const ccy = data?.result.baseCurrency ?? 'USD';
  const nameOf = useCallback((l: LineResult) => (l.kind === 'cash' ? `Cash ${l.id}` : (data?.names[l.id] ?? l.id)), [data]);

  const fxMoveMap = useMemo(() => (data ? buildFxMoveMap(data.input.fxToBase, ccy, data.input.start, data.input.end) : {}), [data, ccy]);

  const rollupRows = useMemo(
    () =>
      data
        ? buildRollup({
            groupBy,
            input: data.input,
            result: data.result,
            accounts: base.data?.accounts ?? [],
            assetMeta: data.assetMeta,
            nameOf,
          })
        : [],
    [data, groupBy, base.data?.accounts, nameOf],
  );

  const currencies = useMemo(() => [...new Set(rollupRows.map((r) => r.currency).filter((c) => c.length > 0))].sort(), [rollupRows]);
  const activeCurrency = currencyFilter !== ALL && !currencies.includes(currencyFilter) ? ALL : currencyFilter;

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rollupRows.filter((row) => {
      if (activeCurrency !== ALL && row.currency !== activeCurrency) return false;
      if (groupBy === 'holding') {
        if (hideCash && row.kind === 'cash') return false;
        if (hideClosed && row.closed) return false;
      }
      if (q) {
        const fullName = row.kind === 'asset' ? (data?.fullNames[row.id] ?? '') : '';
        if (!row.label.toLowerCase().includes(q) && !fullName.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [rollupRows, activeCurrency, groupBy, hideCash, hideClosed, search, data]);

  const rows = useMemo(() => {
    const dir = sort.desc ? -1 : 1;
    return [...filteredRows].sort((a, b) => {
      if (sort.key === 'name') return a.label.localeCompare(b.label) * dir;
      const x = a[sort.key];
      const y = b[sort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x.toNumber() - y.toNumber()) * dir;
    });
  }, [filteredRows, sort]);

  const buildCsv = () => {
    if (!data) return '';
    return buildAttributionCsv(
      rows,
      {
        ...data.result.total,
        averageCapital: data.result.averageCapital,
        averageWeightPct: data.result.averageCapital.gt(0) ? HUNDRED : null,
      },
      ccy,
    );
  };

  const handleExportCsv = async () => {
    if (!data || isBalanceHidden) return;
    const csv = buildCsv();
    const filename = `portfolio-insights-${data.input.start}-to-${data.input.end}.csv`;
    try {
      const outcome = await saveAttributionCsv(ctx, filename, csv);
      if (outcome === 'cancelled') return;
      ctx.api.toast.success(outcome === 'saved' ? `Saved ${filename}.` : 'CSV copied to clipboard.');
    } catch (e) {
      ctx.api.toast.error(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleCopyCsv = async () => {
    if (!data || isBalanceHidden) return;
    const csv = buildCsv();
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
      ctx.api.toast.error('Clipboard copy is not available in this environment.');
      return;
    }
    try {
      await navigator.clipboard.writeText(csv);
      ctx.api.toast.success('CSV copied to clipboard.');
    } catch (e) {
      ctx.api.toast.error(`Copy failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const selectionScope = useMemo(() => JSON.stringify([groupBy, reportKey]), [groupBy, reportKey]);
  const selectedLine = useMemo(
    () =>
      groupBy === 'holding' && selection?.scope === selectionScope && data
        ? (data.result.lines.find((l) => l.key === selection.key) ?? null)
        : null,
    [data, groupBy, selection, selectionScope],
  );
  const money = useMemo(() => new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy }), [ccy]);
  const signed = useMemo(() => new Intl.NumberFormat(undefined, { style: 'currency', currency: ccy, signDisplay: 'exceptZero' }), [ccy]);
  // The table states the currency once in its title, so its cells are plain numbers.
  const amount = useMemo(() => new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), []);
  const signedAmount = useMemo(
    () => new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }),
    [],
  );

  const approxPrefixes = data ? data.approximateAccounts.map((n) => `Account "${n}" uses periodic snapshots;`) : [];
  const noSnapshotNames = new Set(
    data ? data.excludedAccounts.filter((n) => data.warnings.some((w) => w.startsWith(`Account "${n}" has no snapshots`))) : [],
  );
  const notices = data
    ? [
        ...data.excludedAccounts
          .filter((n) => !noSnapshotNames.has(n))
          .map((n) => `Account "${n}" uses holdings tracking (no trade history) and is excluded.`),
        ...data.warnings.filter((w) => !approxPrefixes.some((p) => w.startsWith(p))),
        ...data.result.warnings,
        ...Object.entries(data.result.fxGaps).flatMap(([c, gs]) =>
          gs.map((g) => `${c} FX: no rate from ${g.from} to ${g.to} (${g.days} days).`),
        ),
      ]
    : [];
  const gapLines = data ? data.result.lines.filter((l) => l.kind === 'asset' && l.gaps.length > 0) : [];
  const unreconciled = data ? data.result.lines.filter((l) => !l.reconciled) : [];
  const isRefreshing = base.isFetching || report.isFetching;
  const togglePeriod = prefs?.period && !prefs.period.startsWith('YEAR:') ? prefs.period : null;

  return (
    <Page>
      <PageHeader heading="Portfolio Insights" text="FX attribution and contribution analysis" />
      <PageContent className="space-y-6">
        <div>
          <AnimatedToggleGroup
            aria-label="Report view"
            items={REPORT_VIEWS}
            value={viewMode}
            onValueChange={(next) => savePrefs({ viewMode: next })}
            size="sm"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="max-w-full overflow-x-auto">
            <AnimatedToggleGroup
              aria-label="Period"
              items={PERIODS}
              value={togglePeriod}
              onValueChange={(period) => savePrefs({ period })}
              size="sm"
            />
          </div>
          {years.length > 0 && (
            <Select
              value={prefs?.period.startsWith('YEAR:') ? prefs.period : ''}
              onValueChange={(v) => {
                if (isPeriod(v)) savePrefs({ period: v });
              }}
            >
              <SelectTrigger className="w-[100px]" aria-label="Year">
                <SelectValue placeholder="Year" />
              </SelectTrigger>
              <SelectContent>
                {years.map((y) => (
                  <SelectItem key={y} value={`YEAR:${y}`}>
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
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
          <AccountFilter
            accounts={base.data?.accounts ?? []}
            selectedIds={effectiveAccountIds}
            onChange={(accountIds) => savePrefs({ accountIds })}
          />
          <Select
            value={groupBy}
            onValueChange={(v) => {
              if (!isGroupBy(v)) return;
              if (v !== 'holding') setSelection(null);
              savePrefs({ groupBy: v });
            }}
          >
            <SelectTrigger className="w-[160px]" aria-label="Group by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GROUP_BY_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hasHoldingsAccounts && (
            <div className="flex items-center gap-2">
              <Switch
                id={includeHoldingsId}
                size="sm"
                checked={includeHoldingsAccounts}
                onCheckedChange={(checked) => savePrefs({ includeHoldingsAccounts: checked })}
                aria-label="Include holdings-mode accounts (approx.)"
              />
              <label htmlFor={includeHoldingsId} className="cursor-pointer text-sm select-none">
                Include holdings-mode accounts (approx.)
              </label>
            </div>
          )}
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            aria-label="Refresh"
            onClick={() => void queryClient.invalidateQueries({ queryKey: ['portfolio-insights'] })}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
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
                        {nameOf(l)}: price + FX + income is off by {isBalanceHidden ? MASK : money.format(l.residual.toNumber())}
                      </li>
                    ))}
                    {!data.result.total.reconciled && (
                      <li>
                        Portfolio total is off from (end − start − external flows) by{' '}
                        {isBalanceHidden ? MASK : money.format(data.result.total.residual.toNumber())}
                      </li>
                    )}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
            {gapLines.length > 0 && (
              <Alert variant="warning">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <details className="min-w-0 flex-1">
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
                            <Button size="sm" variant="outline" disabled={resync.isPending} onClick={() => resync.mutate([l.id])}>
                              {resync.isPending && resync.variables?.length === 1 && resync.variables[0] === l.id
                                ? 'Re-syncing…'
                                : 'Re-sync prices'}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </details>
                  <Button size="sm" variant="outline" disabled={resync.isPending} onClick={() => resync.mutate(gapLines.map((l) => l.id))}>
                    {resync.isPending && (resync.variables?.length ?? 0) > 1 ? 'Re-syncing…' : 'Re-sync all'}
                  </Button>
                </div>
              </Alert>
            )}
            {data.approximateAccounts.length > 0 && (
              <Alert variant="default">
                <Info className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>Approximate holdings-mode attribution</AlertTitle>
                <AlertDescription>
                  {data.approximateAccounts.join(', ')}: changes between snapshots are treated as close-price flows (income and intra-period
                  trades are approximate; stock splits across snapshot dates may be approximate).
                </AlertDescription>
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

            {viewMode === 'risk' ? (
              <RiskView
                portfolioDaily={data.result.daily}
                rollupRows={rollupRows}
                groupBy={groupBy}
                start={data.input.start}
                end={data.input.end}
              />
            ) : (
              <>
                <SummaryCard
                  total={data.result.total}
                  averageCapital={data.result.averageCapital}
                  hasForeignExposure={data.result.lines.some((l) => l.currency !== ccy)}
                  performance={data.performance}
                  signed={signed}
                  start={data.input.start}
                  end={data.input.end}
                  maskMoney={isBalanceHidden}
                />

                {rollupRows.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No holdings in this period.</p>
                ) : (
                  <>
                    <Card>
                      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                        <CardTitle className="text-base">{chartView === 'bars' ? 'Contribution' : 'Cumulative attribution'}</CardTitle>
                        <AnimatedToggleGroup
                          aria-label="Chart view"
                          items={CHART_VIEWS}
                          value={chartView}
                          onValueChange={(next) => savePrefs({ chartView: next })}
                          size="sm"
                        />
                      </CardHeader>
                      <CardContent>
                        {chartView === 'cumulative' ? (
                          <CumulativeChart
                            daily={data.result.daily}
                            baseCurrency={ccy}
                            averageCapital={data.result.averageCapital}
                            maskMoney={isBalanceHidden}
                          />
                        ) : (
                          <ContributionChart
                            rows={rollupRows}
                            baseCurrency={ccy}
                            averageCapital={data.result.averageCapital}
                            maskMoney={isBalanceHidden}
                          />
                        )}
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="space-y-3">
                        <CardTitle className="text-base">Holdings ({ccy})</CardTitle>
                        <TableToolbar
                          search={search}
                          onSearchChange={setSearch}
                          currency={activeCurrency}
                          onCurrencyChange={setCurrencyFilter}
                          currencies={currencies}
                          hideCash={hideCash}
                          onHideCashChange={setHideCash}
                          hideClosed={hideClosed}
                          onHideClosedChange={setHideClosed}
                          showCashAndClosedToggles={groupBy === 'holding'}
                          onExportCsv={() => void handleExportCsv()}
                          onCopyCsv={() => void handleCopyCsv()}
                          disableExport={isBalanceHidden}
                          disableExportTitle={isBalanceHidden ? 'Disabled while balances are hidden' : undefined}
                        />
                      </CardHeader>
                      <CardContent className="overflow-x-auto p-0">
                        <TooltipProvider>
                          <Table>
                            <TableHeader>
                              <TableRow>
                                {COLUMNS.map((c) => (
                                  <TableHead
                                    key={c.key}
                                    className={c.key === 'name' ? 'bg-card sticky left-0 z-[1] px-2.5' : 'px-2.5 text-right'}
                                    aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                                  >
                                    <button
                                      type="button"
                                      className="inline-flex items-center gap-1 hover:underline"
                                      onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : c.key !== 'name' }))}
                                    >
                                      {c.label}
                                      {sort.key === c.key &&
                                        (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
                                    </button>
                                  </TableHead>
                                ))}
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {rows.length === 0 ? (
                                <TableRow>
                                  <TableCell colSpan={COLUMNS.length} className="text-muted-foreground py-6 text-center text-sm">
                                    No rows match the current filters.
                                  </TableCell>
                                </TableRow>
                              ) : (
                                rows.map((row) => {
                                  const foreign = row.currency !== '' && row.currency !== ccy;
                                  const move = foreign ? (fxMoveMap[row.currency] ?? null) : null;
                                  const labelIsCurrency = move !== null && row.label === row.currency;
                                  const fullName = row.kind === 'asset' ? data.fullNames[row.id] : undefined;
                                  const isHolding = groupBy === 'holding' && row.line != null;
                                  return (
                                    <TableRow key={row.key}>
                                      <TableCell className="bg-card sticky left-0 z-[1] px-2.5 font-medium whitespace-nowrap">
                                        <div className="flex flex-col">
                                          <span className="inline-flex items-center gap-1">
                                            {isHolding ? (
                                              <button
                                                type="button"
                                                className="cursor-pointer text-left hover:underline"
                                                title={fullName}
                                                onClick={() => setSelection({ key: row.key, scope: selectionScope })}
                                              >
                                                {row.label}
                                              </button>
                                            ) : labelIsCurrency ? (
                                              <Tooltip>
                                                <TooltipTrigger asChild>
                                                  <button
                                                    type="button"
                                                    className="cursor-help underline decoration-dotted underline-offset-4"
                                                  >
                                                    {row.label}
                                                  </button>
                                                </TooltipTrigger>
                                                <TooltipContent className="max-w-xs">{move}</TooltipContent>
                                              </Tooltip>
                                            ) : (
                                              row.label
                                            )}
                                            {row.kind === 'asset' && row.closed && (
                                              <Badge variant="secondary" className="ml-1">
                                                Closed
                                              </Badge>
                                            )}
                                            {!row.reconciled && (
                                              <AlertTriangle
                                                className="text-destructive h-4 w-4"
                                                aria-label={`Does not reconcile (off by ${isBalanceHidden ? MASK : money.format(row.residual.toNumber())})`}
                                              />
                                            )}
                                            {move && !labelIsCurrency ? (
                                              <Tooltip>
                                                <TooltipTrigger asChild>
                                                  <button
                                                    type="button"
                                                    className="text-muted-foreground ml-1 cursor-help text-xs underline decoration-dotted underline-offset-4"
                                                  >
                                                    {row.currency}
                                                  </button>
                                                </TooltipTrigger>
                                                <TooltipContent className="max-w-xs">{move}</TooltipContent>
                                              </Tooltip>
                                            ) : (
                                              foreign &&
                                              row.kind === 'asset' && (
                                                <span className="text-muted-foreground ml-1 text-xs">{row.currency}</span>
                                              )
                                            )}
                                          </span>
                                          {fullName && (
                                            <span
                                              className="text-muted-foreground block max-w-[180px] truncate overflow-hidden text-xs font-normal"
                                              style={{ maxWidth: 180 }}
                                              title={fullName}
                                            >
                                              {fullName}
                                            </span>
                                          )}
                                        </div>
                                      </TableCell>
                                      <ValueCells
                                        c={row}
                                        money={amount}
                                        signed={signedAmount}
                                        notApplicable={{
                                          price: row.kind === 'cash',
                                          income: row.kind === 'cash',
                                          fx: row.currency === ccy,
                                        }}
                                        averageWeightPct={row.averageWeightPct}
                                        standaloneReturnPct={row.standaloneReturnPct}
                                        maskMoney={isBalanceHidden}
                                      />
                                    </TableRow>
                                  );
                                })
                              )}
                            </TableBody>
                            <TableFooter className="bg-muted">
                              <TableRow className="font-semibold">
                                <TableCell className="bg-muted sticky left-0 z-[1] px-2.5">Total</TableCell>
                                <ValueCells
                                  c={data.result.total}
                                  money={amount}
                                  signed={signedAmount}
                                  averageWeightPct={data.result.averageCapital.gt(0) ? HUNDRED : null}
                                  standaloneReturnPct={data.result.total.contributionPp}
                                  maskMoney={isBalanceHidden}
                                />
                              </TableRow>
                            </TableFooter>
                          </Table>
                        </TooltipProvider>
                      </CardContent>
                    </Card>
                  </>
                )}

                <HoldingDrawer
                  line={selectedLine}
                  name={selectedLine ? nameOf(selectedLine) : ''}
                  fullName={selectedLine && selectedLine.kind === 'asset' ? data.fullNames[selectedLine.id] : undefined}
                  baseCurrency={ccy}
                  averageCapital={data.result.averageCapital}
                  start={data.input.start}
                  end={data.input.end}
                  fxMove={selectedLine && selectedLine.currency !== ccy ? (fxMoveMap[selectedLine.currency] ?? null) : null}
                  activities={data.input.activities}
                  resyncPending={resync.isPending}
                  onResync={(assetId) => resync.mutate([assetId])}
                  onClose={() => setSelection(null)}
                  maskMoney={isBalanceHidden}
                />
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
  averageWeightPct,
  standaloneReturnPct,
  maskMoney = false,
}: {
  c: Components;
  money: Intl.NumberFormat;
  signed: Intl.NumberFormat;
  notApplicable?: NotApplicable;
  averageWeightPct: Decimal | null;
  standaloneReturnPct: Decimal | null;
  maskMoney?: boolean;
}) {
  const moneyTone = (d: Decimal, colored: boolean) => (maskMoney ? '' : toneClass(d, colored));
  const fmtVal = (d: Decimal, f: Intl.NumberFormat) => (maskMoney ? MASK : f.format(displayNum(d)));
  const cell = (d: Decimal, f: Intl.NumberFormat, opts: { colored?: boolean; pp?: Decimal | null; na?: boolean } = {}) => {
    const { colored = false, pp, na = false } = opts;
    if (na && displayNum(d) === 0 && (!pp || displayNum(pp) === 0)) {
      return (
        <TableCell className="text-muted-foreground px-2.5 text-right tabular-nums">
          <span aria-hidden="true">–</span>
          <span className="sr-only">Not applicable</span>
        </TableCell>
      );
    }
    return (
      <TableCell className={`px-2.5 text-right tabular-nums ${moneyTone(d, colored)}`}>
        {fmtVal(d, f)}
        {pp !== undefined && <div className={`text-xs ${ppToneClass(pp)}`}>{fmtPct(pp?.toNumber(), '–')}</div>}
      </TableCell>
    );
  };
  const incomeNa =
    Boolean(notApplicable.income) &&
    displayNum(c.income) === 0 &&
    (!c.incomePp || displayNum(c.incomePp) === 0) &&
    c.grossIncome.isZero() &&
    c.feesAndTaxes.isZero();
  const incomeCell =
    !incomeNa && !c.feesAndTaxes.isZero() ? (
      <TableCell className={`px-2.5 text-right tabular-nums ${moneyTone(c.income, true)}`}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className="cursor-help text-right underline decoration-dotted underline-offset-4">
              {fmtVal(c.income, signed)}
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs space-y-1">
            <div className="flex justify-between gap-4">
              <span>Gross income</span>
              <span className="font-medium tabular-nums">{fmtVal(c.grossIncome, signed)}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span>Fees &amp; taxes</span>
              <span className="font-medium tabular-nums">{fmtVal(c.feesAndTaxes, signed)}</span>
            </div>
          </TooltipContent>
        </Tooltip>
        <div className={`text-xs ${ppToneClass(c.incomePp)}`}>{fmtPct(c.incomePp?.toNumber(), '–')}</div>
      </TableCell>
    ) : (
      cell(c.income, signed, { colored: true, pp: c.incomePp, na: incomeNa })
    );
  return (
    <>
      {cell(c.startValue, money)}
      {cell(c.endValue, money)}
      {cell(c.netFlows, signed)}
      {incomeCell}
      {cell(c.priceEffect, signed, { colored: true, pp: c.pricePp, na: notApplicable.price })}
      {cell(c.fxEffect, signed, { colored: true, pp: c.fxPp, na: notApplicable.fx })}
      {cell(c.gain, signed, { colored: true })}
      <TableCell className={`px-2.5 text-right tabular-nums ${ppToneClass(c.contributionPp)}`}>
        {fmtPct(c.contributionPp?.toNumber(), '–')}
      </TableCell>
      <TableCell className={`px-2.5 text-right tabular-nums ${averageWeightPct == null ? 'text-muted-foreground' : ''}`}>
        {fmtUnsignedPct(averageWeightPct?.toNumber(), '–')}
      </TableCell>
      <TableCell className={`px-2.5 text-right tabular-nums ${ppToneClass(standaloneReturnPct)}`}>
        {fmtPct(standaloneReturnPct?.toNumber(), '–')}
      </TableCell>
    </>
  );
}
