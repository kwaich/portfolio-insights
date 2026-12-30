import type { QueryClient } from '@tanstack/react-query';
import type { Asset, ExchangeRateDateQuery, Holding, HostAPI, Quote, UnlistenFn } from '@wealthfolio/addon-sdk';
import { format } from 'date-fns';
import { activeAssetIds, settlesInAccountCurrency } from './attribution/attribute';
import { addDays, daysBetween } from './attribution/series';
import { synthesizeSnapshotActivities, type SnapshotPosition, type SnapshotRecord } from './attribution/snapshots';
import type { AttributionInput, EngineActivity, PricePoint } from './attribution/types';

const FX_CHUNK = 500;
const FX_STALE_TIME_MS = 5 * 60_000;
const IPC_CONCURRENCY = 8;
const SYNC_TIMEOUT_MS = 120_000;
const MORNINGSTAR_ID = /^0P[0-9A-Z]{8}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// Activities carry a timestamp: take the calendar day in settings.timezone (matching Wealthfolio's
// local_date), keeping date-only strings as is so negative UTC offsets don't shift them back a day.
function makeDayFormatter(timeZone?: string, warn?: (msg: string) => void): (d: Date | string) => string {
  let formatter: Intl.DateTimeFormat | undefined;
  if (timeZone) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      warn?.(`Invalid timezone "${timeZone}"; falling back to local timezone`);
    }
  }
  return (d) => {
    if (typeof d === 'string' && ISO_DAY.test(d)) return d;
    const date = d instanceof Date ? d : new Date(d);
    if (formatter) {
      const parts = formatter.formatToParts(date);
      const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value;
      return `${get('year')}-${get('month')}-${get('day')}`;
    }
    return format(date, 'yyyy-MM-dd');
  };
}

/** Calendar day (`YYYY-MM-DD`) for `d` in `timeZone`, falling back to local time if unset/invalid. */
export function calendarDay(d: Date | string, timeZone?: string): string {
  return makeDayFormatter(timeZone)(d);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i]);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

type Limiter = <T>(fn: () => Promise<T>) => Promise<T>;

function createLimiter(limit: number): Limiter {
  let active = 0;
  const queue: Array<() => void> = [];
  const drain = () => {
    while (active < limit && queue.length > 0) {
      active++;
      queue.shift()!();
    }
  };
  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push(() => {
        Promise.resolve()
          .then(fn)
          .then(resolve, reject)
          .finally(() => {
            active--;
            drain();
          });
      });
      drain();
    });
}

const isCashAsset = (id?: string | null) => !id || id.startsWith('$CASH');
const toIso = (d: Date | string | undefined) => {
  if (!d) return undefined;
  const parsed = d instanceof Date ? d : new Date(d);
  return Number.isNaN(parsed.getTime()) ? String(d) : parsed.toISOString();
};

export interface AssetMeta {
  instrumentType?: string | null;
  kind?: string | null;
}

export interface PerformanceMetricsSummary {
  twr: number | null;
  annualizedTwr: number | null;
  irr: number | null;
  annualizedIrr: number | null;
  returnOnCost?: number | null;
  twrUnavailableReason?: string | null;
  volatility: number | null;
  maxDrawdown: number | null;
  peakDate: string | null;
  troughDate: string | null;
  recoveryDate: string | null;
}

export type FxRateFetcher = (
  fromCurrency: string,
  toCurrency: string,
  dates: string[],
) => Promise<Array<{ date: string; rate: number | null; error: string | null }>>;

type FxRateEntry = { rate: number | null; error: string | null };
type FxRateCache = Record<string, FxRateEntry>;

const hasOwn = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

async function fetchRateChunks(api: HostAPI, pairs: ExchangeRateDateQuery[], limit?: Limiter) {
  const chunkPairs: ExchangeRateDateQuery[][] = [];
  for (let i = 0; i < pairs.length; i += FX_CHUNK) chunkPairs.push(pairs.slice(i, i + FX_CHUNK));
  const run = (chunk: ExchangeRateDateQuery[]) =>
    limit ? limit(() => api.exchangeRates.getRatesForDates(chunk)) : api.exchangeRates.getRatesForDates(chunk);
  const results = await mapLimit(chunkPairs, IPC_CONCURRENCY, run);
  return results.flat();
}

const sameKey = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && b.every((part, i) => a[i] === part);

/**
 * Cached per-pair FX rate fetcher keyed under `['portfolio-insights', 'attribution', 'fx', to, from]`
 * so expanding the date range requests only missing dates while attribution invalidation forces a refetch.
 * Entries with `rate == null` are never cached so transient errors can retry on the next call.
 * Shares a single `IPC_CONCURRENCY` limiter across all pairs and chunks issued through this fetcher.
 */
export function createFxRateFetcher(api: HostAPI, queryClient: QueryClient): FxRateFetcher {
  const limit = createLimiter(IPC_CONCURRENCY);
  const readFreshCache = (key: readonly string[]): FxRateCache | null => {
    const state = queryClient.getQueryState<FxRateCache>(key);
    return state?.data != null && !state.isInvalidated && Date.now() - state.dataUpdatedAt < FX_STALE_TIME_MS ? state.data : null;
  };
  return async (fromCurrency, toCurrency, dates) => {
    if (dates.length === 0) return [];
    const key = ['portfolio-insights', 'attribution', 'fx', toCurrency, fromCurrency] as const;
    const initialState = queryClient.getQueryState<FxRateCache>(key);
    const startedInvalidated = Boolean(initialState?.isInvalidated);
    const cached = readFreshCache(key) ?? {};
    const missing = [...new Set(dates.filter((d) => !hasOwn(cached, d)))];
    const fetched = new Map<string, FxRateEntry>();
    if (missing.length > 0) {
      const pairs = missing.map((date) => ({ fromCurrency, toCurrency, date }));
      let invalidated = false;
      const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
        if (!sameKey(event.query.queryKey, key)) return;
        // TanStack Query suppresses repeat `invalidate` events while `isInvalidated` is already true,
        // so also discard writes when an already-invalidated fetch is overtaken by a newer success write.
        if (
          (event.type === 'updated' && (event.action.type === 'invalidate' || (startedInvalidated && event.action.type === 'success'))) ||
          event.type === 'removed'
        ) {
          invalidated = true;
        }
      });
      let rows;
      try {
        rows = await fetchRateChunks(api, pairs, limit);
      } finally {
        unsubscribe();
      }
      const cacheUpdates: FxRateCache = {};
      let hasUpdates = false;
      for (const r of rows) {
        const entry: FxRateEntry = { rate: r.rate, error: r.error };
        fetched.set(r.date, entry);
        if (r.rate != null) {
          cacheUpdates[r.date] = entry;
          hasUpdates = true;
        }
      }
      if (hasUpdates && !invalidated) {
        const latest = readFreshCache(key) ?? {};
        queryClient.setQueryData<FxRateCache>(key, { ...latest, ...cacheUpdates });
      }
    }
    return dates.map((date) => {
      const entry = fetched.get(date) ?? (hasOwn(cached, date) ? cached[date] : { rate: null, error: null });
      return { date, rate: entry.rate, error: entry.error };
    });
  };
}

interface LoadedInput {
  input: AttributionInput;
  /** HOLDINGS-mode accounts left out (all when disabled, or those with no snapshots on or before end). */
  excludedAccounts: string[];
  /** HOLDINGS-mode accounts included via periodic snapshots. */
  approximateAccounts: string[];
  /** Accounts the report covers. */
  accountIds: string[];
  warnings: string[];
  /** Display label per asset id. */
  names: Record<string, string>;
  /** Full asset name when non-empty and different from `names[assetId]`. */
  fullNames: Record<string, string>;
  /** Asset metadata merged with any snapshot-only assets fetched during this load. */
  assetMeta: Record<string, AssetMeta>;
  /** Wealthfolio's performance summary over the same accounts and dates. */
  performance: PerformanceMetricsSummary | null;
  /** Wealthfolio's TWR over the same accounts and dates. */
  twr: number | null;
}

export type BaseData = Awaited<ReturnType<typeof loadBase>>;

/** Everything that doesn't depend on the chosen period or account. */
export async function loadBase(api: HostAPI) {
  const [settings, accounts, activities] = await Promise.all([api.settings.get(), api.accounts.getAll(), api.activities.getAll()]);
  const holdingsAccountIds = new Set(accounts.filter((a) => a.trackingMode === 'HOLDINGS').map((a) => a.id));
  const assetIds = [
    ...new Set(
      activities.flatMap((a) =>
        isCashAsset(a.assetId) || holdingsAccountIds.has(a.accountId) || (a.status != null && a.status !== 'POSTED') ? [] : [a.assetId],
      ),
    ),
  ];
  const multipliers: Record<string, string> = {};
  const assetMeta: Record<string, AssetMeta> = {};
  const profileErrors: Record<string, string> = {};
  await mapLimit(assetIds, IPC_CONCURRENCY, (id) =>
    api.assets.getProfile(id).then(
      (asset) => {
        if (!asset) {
          profileErrors[id] = `Asset profile for ${id} unavailable; valued at 1 unit per contract`;
          return;
        }
        multipliers[id] = contractMultiplier(asset);
        assetMeta[id] = { instrumentType: asset.instrumentType ?? null, kind: asset.kind ?? null };
      },
      (e) => void (profileErrors[id] = `Asset profile for ${id} unavailable (${e}); valued at 1 unit per contract`),
    ),
  );
  return { settings, accounts, activities, multipliers, assetMeta, profileErrors };
}

/** Mirrors Wealthfolio's `contract_multiplier_from_asset_metadata` (core/src/assets/assets_model.rs). */
function contractMultiplier(asset: Asset): string {
  const isOption = asset.instrumentType === 'OPTION';
  const m = asset.metadata ?? {};
  const option = m.option as { multiplier?: unknown } | undefined;
  const explicit = isOption && option?.multiplier != null ? option.multiplier : m.contractMultiplier;
  const n = Number(explicit);
  return explicit != null && n > 0 ? String(explicit) : isOption ? '100' : '1';
}

function recordAssetName(
  names: Record<string, string>,
  fullNames: Record<string, string>,
  assetId: string,
  rawSymbol: string,
  rawName?: string | null,
) {
  // Funds often have a Morningstar id (e.g. 0P0001AF7U) as their symbol; their name reads better.
  const symbol = MORNINGSTAR_ID.test(rawSymbol) ? '' : rawSymbol;
  names[assetId] = symbol || rawName || rawSymbol || assetId;
  if (rawName && rawName !== names[assetId]) fullNames[assetId] = rawName;
}

function selectSnapshotDates(dates: string[], start: string | null, end: string): string[] {
  const filtered = [...new Set(dates.filter((d) => d <= end))].sort();
  if (start === null) return filtered;
  const beforeOrAt = filtered.filter((d) => d <= start);
  const opening = beforeOrAt[beforeOrAt.length - 1];
  const after = filtered.filter((d) => d > start);
  return opening ? [opening, ...after] : after;
}

function mapHoldingToPosition(h: Holding): SnapshotPosition | null {
  if (h.holdingType === 'security') {
    return {
      kind: 'security',
      assetId: h.instrument?.id ?? h.id,
      currency: h.localCurrency,
      quantity: String(h.quantity),
    };
  }
  if (h.holdingType === 'cash') {
    return {
      kind: 'cash',
      currency: h.localCurrency,
      quantity: String(h.quantity),
    };
  }
  return null;
}

/** `start: null` means since inception (the day before the first activity). */
export async function loadAttributionInput(
  api: HostAPI,
  base: BaseData,
  opts: { accountId?: string; accountIds?: string[]; start: string | null; end: string; includeHoldingsAccounts?: boolean },
  getHistory: (assetId: string) => Promise<Quote[]>,
  getFxRates?: FxRateFetcher,
): Promise<LoadedInput> {
  const { settings, accounts } = base;
  const includeHoldingsAccounts = opts.includeHoldingsAccounts ?? false;
  const selectedIds =
    opts.accountIds && opts.accountIds.length > 0 ? new Set(opts.accountIds) : opts.accountId ? new Set([opts.accountId]) : null;
  const inScope = (id: string) => !selectedIds || selectedIds.has(id);
  const rawActivities = selectedIds ? base.activities.filter((a) => selectedIds.has(a.accountId)) : base.activities;
  const baseCurrency = settings.baseCurrency;
  const holdingsAccounts = accounts.filter((a) => a.trackingMode === 'HOLDINGS' && inScope(a.id));
  const holdingsIds = new Set(holdingsAccounts.map((a) => a.id));
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  const toDay = makeDayFormatter(settings.timezone, (msg) => api.logger.warn(msg));
  const activities: EngineActivity[] = rawActivities
    .filter((a) => !holdingsIds.has(a.accountId) && (a.status == null || a.status === 'POSTED'))
    .map((a) => {
      const flowMeta = a.metadata?.flow as { is_external?: unknown } | undefined;
      const isExternal = typeof flowMeta?.is_external === 'boolean' ? flowMeta.is_external : undefined;
      return {
        date: toDay(a.date),
        type: a.activityType,
        subtype: a.subtype,
        assetId: isCashAsset(a.assetId) ? null : a.assetId,
        quantity: a.quantity,
        unitPrice: a.unitPrice,
        amount: a.amount,
        fee: a.fee,
        tax: a.tax,
        currency: a.currency,
        accountId: a.accountId,
        accountCurrency: a.accountCurrency,
        accountType: accountById.get(a.accountId)?.accountType,
        isExternal,
        fxRate: a.fxRate,
        timestamp: toIso(a.date),
        createdAt: toIso(a.createdAt),
        id: a.id,
      };
    })
    .filter((a) => a.date <= opts.end);

  const names: Record<string, string> = {};
  const fullNames: Record<string, string> = {};
  for (const a of rawActivities) {
    if (isCashAsset(a.assetId)) continue;
    recordAssetName(names, fullNames, a.assetId, a.assetSymbol, a.assetName);
  }

  const warnings = new Set<string>();
  const excludedAccounts: string[] = [];
  const approximateAccounts: string[] = [];
  const includedHoldingsIds = new Set<string>();
  let multipliers = base.multipliers;
  let assetMeta = base.assetMeta;
  let profileErrors = base.profileErrors;

  if (includeHoldingsAccounts && holdingsAccounts.length > 0) {
    const infosByAccount = await mapLimit(holdingsAccounts, IPC_CONCURRENCY, (account) =>
      api.snapshots.getAll(account.id, undefined, opts.end),
    );
    const fetchPairs: Array<{ accountId: string; date: string }> = [];
    holdingsAccounts.forEach((account, i) => {
      const dates = selectSnapshotDates(
        infosByAccount[i].map((info) => info.snapshotDate),
        opts.start,
        opts.end,
      );
      for (const date of dates) fetchPairs.push({ accountId: account.id, date });
    });
    const holdingsByPair = await mapLimit(fetchPairs, IPC_CONCURRENCY, ({ accountId, date }) => api.snapshots.getByDate(accountId, date));
    const recordsByAccount = new Map<string, SnapshotRecord[]>();
    const holdingsByAccount = new Map<string, Holding[]>();
    fetchPairs.forEach(({ accountId, date }, i) => {
      const holdings = holdingsByPair[i];
      const positions = holdings.flatMap((h) => {
        const p = mapHoldingToPosition(h);
        return p ? [p] : [];
      });
      const records = recordsByAccount.get(accountId) ?? [];
      records.push({ date, positions });
      recordsByAccount.set(accountId, records);
      const rawHoldings = holdingsByAccount.get(accountId) ?? [];
      rawHoldings.push(...holdings);
      holdingsByAccount.set(accountId, rawHoldings);
    });

    const snapshotAssetIds = new Set<string>();
    for (const account of holdingsAccounts) {
      const syn = synthesizeSnapshotActivities(account.id, account.name, recordsByAccount.get(account.id) ?? [], opts.start, opts.end);
      if (syn.warning) warnings.add(syn.warning);
      if (!syn.included) {
        excludedAccounts.push(account.name);
        continue;
      }
      includedHoldingsIds.add(account.id);
      approximateAccounts.push(account.name);
      activities.push(...syn.activities);
      for (const h of holdingsByAccount.get(account.id) ?? []) {
        if (h.holdingType !== 'security') continue;
        const assetId = (h.instrument?.id ?? h.id).trim();
        if (!assetId) continue;
        if (!hasOwn(names, assetId)) {
          recordAssetName(names, fullNames, assetId, h.instrument?.symbol ?? '', h.instrument?.name);
        }
        snapshotAssetIds.add(assetId);
      }
    }

    const snapshotOnlyIds = [...snapshotAssetIds].filter((id) => !hasOwn(base.multipliers, id));
    if (snapshotOnlyIds.length > 0) {
      const nextMultipliers = { ...base.multipliers };
      const nextAssetMeta = { ...base.assetMeta };
      const nextProfileErrors = { ...base.profileErrors };
      await mapLimit(snapshotOnlyIds, IPC_CONCURRENCY, (id) =>
        api.assets.getProfile(id).then(
          (asset) => {
            if (!asset) {
              nextProfileErrors[id] = `Asset profile for ${id} unavailable; valued at 1 unit per contract`;
              return;
            }
            nextMultipliers[id] = contractMultiplier(asset);
            nextAssetMeta[id] = { instrumentType: asset.instrumentType ?? null, kind: asset.kind ?? null };
            delete nextProfileErrors[id];
          },
          (e) => {
            nextProfileErrors[id] = `Asset profile for ${id} unavailable (${e}); valued at 1 unit per contract`;
          },
        ),
      );
      multipliers = nextMultipliers;
      assetMeta = nextAssetMeta;
      profileErrors = nextProfileErrors;
    }
  } else {
    excludedAccounts.push(...holdingsAccounts.map((a) => a.name));
  }

  const accountIds = accounts.filter((a) => inScope(a.id) && (!holdingsIds.has(a.id) || includedHoldingsIds.has(a.id))).map((a) => a.id);

  const firstDay = activities.reduce((m, a) => (a.date < m ? a.date : m), opts.end);
  const start = opts.start ?? addDays(firstDay, -1);

  // Started now so it overlaps the quote and FX requests; loadPerformance never rejects.
  const performancePromise = loadPerformance(api, accountIds, start, opts.end);

  const assetIds = activeAssetIds(activities, start, opts.end, multipliers);
  const days = daysBetween(start, opts.end);
  for (const id of assetIds) if (profileErrors[id]) warnings.add(profileErrors[id]);
  const fxToBase: Record<string, PricePoint[]> = {};
  const fetchRates = async (currencies: Set<string>) => {
    currencies.delete(baseCurrency);
    if (getFxRates) {
      const list = [...currencies];
      const byCurrency = await mapLimit(list, IPC_CONCURRENCY, (c) => getFxRates(c, baseCurrency, days));
      list.forEach((c, i) => {
        for (const r of byCurrency[i]) {
          if (r.rate == null) warnings.add(`FX ${c}/${baseCurrency}: ${r.error ?? 'no rate'}`);
          else (fxToBase[c] ??= []).push({ date: r.date, value: r.rate });
        }
      });
      return;
    }
    const pairs = [...currencies].flatMap((c) => days.map((date) => ({ fromCurrency: c, toCurrency: baseCurrency, date })));
    const rows = await fetchRateChunks(api, pairs);
    for (const r of rows) {
      if (r.rate == null) warnings.add(`FX ${r.fromCurrency}/${r.toCurrency}: ${r.error ?? 'no rate'}`);
      else (fxToBase[r.fromCurrency] ??= []).push({ date: r.date, value: r.rate });
    }
  };

  const activityCurrencies = new Set<string>();
  for (const a of activities) {
    activityCurrencies.add(a.currency);
    if (settlesInAccountCurrency(a) && a.accountCurrency) activityCurrencies.add(a.accountCurrency);
  }
  const [histories] = await Promise.all([mapLimit(assetIds, IPC_CONCURRENCY, getHistory), fetchRates(new Set(activityCurrencies))]);
  const quotes: AttributionInput['quotes'] = {};
  assetIds.forEach((id, i) => {
    const valid = histories[i]
      .map((q) => ({ date: q.timestamp.slice(0, 10), timestamp: q.timestamp, value: q.close, currency: q.currency }))
      .filter((p) => p.date <= opts.end)
      .sort((x, y) => x.timestamp.localeCompare(y.timestamp));
    if (valid.length === 0) return;
    quotes[id] = {
      currency: valid[valid.length - 1].currency,
      points: valid.map(({ date, value }) => ({ date, value })),
    };
  });
  // Quote currencies nobody traded in (rare) are only known now.
  await fetchRates(
    new Set(
      Object.values(quotes)
        .map((q) => q.currency)
        .filter((c) => !activityCurrencies.has(c)),
    ),
  );

  const performance = await performancePromise;
  return {
    input: { baseCurrency, start, end: opts.end, activities, quotes, fxToBase, multipliers },
    excludedAccounts,
    approximateAccounts,
    accountIds,
    warnings: [...warnings],
    names,
    fullNames,
    assetMeta,
    performance,
    twr: performance?.twr ?? null,
  };
}

/**
 * Wealthfolio's own performance summary over the same accounts; null if the host can't compute it.
 * Several accounts need the host's account-scope `filter`, which the bridge forwards but the
 * SDK type doesn't declare (the old "TOTAL" pseudo-account id no longer works).
 */
function toFiniteNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export async function loadPerformance(
  api: HostAPI,
  accountIds: string[],
  start: string,
  end: string,
): Promise<PerformanceMetricsSummary | null> {
  if (accountIds.length === 0) return null;
  const args =
    accountIds.length === 1
      ? { itemType: 'account' as const, itemId: accountIds[0], startDate: start, endDate: end }
      : {
          itemType: 'account' as const,
          itemId: 'portfolio-insights:scope',
          startDate: start,
          endDate: end,
          filter: { type: 'accounts', accountIds },
        };
  try {
    const r = await api.performance.calculateSummary(args);
    const returns = isRecord(r.returns) ? r.returns : undefined;
    const twrRaw = returns?.twr;
    const mwrRaw = returns?.moneyWeighted;
    const rocRaw = returns?.returnOnCost;
    const unavailableReason = isRecord(twrRaw) && typeof twrRaw.unavailableReason === 'string' ? twrRaw.unavailableReason.trim() : '';
    return {
      twr: isRecord(twrRaw) ? toFiniteNumber(twrRaw.period) : toFiniteNumber(twrRaw),
      annualizedTwr: isRecord(twrRaw) ? toFiniteNumber(twrRaw.annualized) : toFiniteNumber(returns?.annualizedTwr),
      irr: isRecord(mwrRaw) ? toFiniteNumber(mwrRaw.period) : toFiniteNumber(returns?.irr),
      annualizedIrr: isRecord(mwrRaw) ? toFiniteNumber(mwrRaw.annualized) : toFiniteNumber(returns?.annualizedIrr),
      returnOnCost: isRecord(rocRaw) ? toFiniteNumber(rocRaw.period) : null,
      twrUnavailableReason: unavailableReason || null,
      volatility: toFiniteNumber(r.risk?.volatility),
      maxDrawdown: toFiniteNumber(r.risk?.maxDrawdown),
      peakDate: r.risk?.peakDate ?? null,
      troughDate: r.risk?.troughDate ?? null,
      recoveryDate: r.risk?.recoveryDate ?? null,
    };
  } catch (e) {
    api.logger.warn(`TWR unavailable for ${accountIds.join(', ')}: ${String(e)}`);
    return null;
  }
}

/** Wealthfolio's own TWR over the same accounts; null if the host can't compute it. */
export async function loadTwr(api: HostAPI, accountIds: string[], start: string, end: string): Promise<number | null> {
  return (await loadPerformance(api, accountIds, start, end))?.twr ?? null;
}

const makeAbortError = () => Object.assign(new Error('Price re-sync cancelled'), { name: 'AbortError' });

const safeUnlisten = (u: UnlistenFn) => {
  try {
    u();
  } catch {
    // Ignore listener teardown errors so remaining unlisteners and settlement still run.
  }
};

/**
 * Re-download quote history for one or more assets. `market.sync` only queues a background job on
 * the host, so wait for Wealthfolio's portfolio-update event before reporting completion.
 */
export async function resyncPrices(api: HostAPI, assetIds: string | string[], signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw makeAbortError();
  const ids = [...new Set((Array.isArray(assetIds) ? assetIds : [assetIds]).map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return;
  let settled = false;
  const unlisteners: UnlistenFn[] = [];
  const cleanup = () => {
    for (const u of unlisteners.splice(0)) safeUnlisten(u);
  };
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => finish(() => reject(makeAbortError()));
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      cleanup();
      fn();
    };
    const subscribe = (start: () => Promise<UnlistenFn>) =>
      Promise.resolve()
        .then(start)
        .then((u) => {
          if (settled) safeUnlisten(u);
          else unlisteners.push(u);
        });
    const timer = setTimeout(() => finish(() => reject(new Error('Wealthfolio did not finish the price sync in time'))), SYNC_TIMEOUT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    Promise.all([
      subscribe(() => api.events.portfolio.onUpdateComplete(() => finish(resolve))),
      subscribe(() => api.events.portfolio.onUpdateError<unknown>((e) => finish(() => reject(new Error(String(e.payload)))))),
    ])
      .then(() => {
        if (settled) return;
        return api.market.sync(ids, true);
      })
      .catch((e: unknown) => finish(() => reject(e)));
  });
}

/**
 * Subscribe passively to Wealthfolio's `portfolio:update-complete` event, skipping notifications
 * while `isSuppressed()` is true (e.g., during our own active `resyncPrices` mutation).
 * Returns an idempotent teardown function that safely handles late subscription resolution and errors.
 */
export function subscribePortfolioUpdates(api: HostAPI, onUpdate: () => void, isSuppressed: () => boolean): () => void {
  let disposed = false;
  let unlisten: UnlistenFn | undefined;
  try {
    Promise.resolve(
      api.events.portfolio.onUpdateComplete(() => {
        if (!disposed && !isSuppressed()) onUpdate();
      }),
    ).then(
      (u) => {
        if (disposed) safeUnlisten(u);
        else unlisten = u;
      },
      () => {
        // Ignore host subscription failure so unmount/teardown cannot leak an unhandled rejection.
      },
    );
  } catch {
    // Ignore synchronous host subscription errors.
  }
  return () => {
    if (disposed) return;
    disposed = true;
    if (unlisten) {
      safeUnlisten(unlisten);
      unlisten = undefined;
    }
  };
}
