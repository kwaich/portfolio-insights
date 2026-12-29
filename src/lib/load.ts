import type { Asset, ExchangeRateDateQuery, HostAPI, Quote, UnlistenFn } from '@wealthfolio/addon-sdk';
import { format } from 'date-fns';
import { activeAssetIds, settlesInAccountCurrency } from './attribution/attribute';
import { addDays, daysBetween } from './attribution/series';
import type { AttributionInput, EngineActivity, PricePoint } from './attribution/types';

const FX_CHUNK = 500;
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

const isCashAsset = (id?: string | null) => !id || id.startsWith('$CASH');
const toIso = (d: Date | string | undefined) => {
  if (!d) return undefined;
  const parsed = d instanceof Date ? d : new Date(d);
  return Number.isNaN(parsed.getTime()) ? String(d) : parsed.toISOString();
};

interface LoadedInput {
  input: AttributionInput;
  /** HOLDINGS-mode accounts have no trade history, so they are left out. */
  excludedAccounts: string[];
  /** Accounts the report covers. */
  accountIds: string[];
  warnings: string[];
  /** Display label per asset id. */
  names: Record<string, string>;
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
  const profileErrors: Record<string, string> = {};
  await mapLimit(assetIds, IPC_CONCURRENCY, (id) =>
    api.assets.getProfile(id).then(
      (asset) => void (multipliers[id] = contractMultiplier(asset)),
      (e) => void (profileErrors[id] = `Asset profile for ${id} unavailable (${e}); valued at 1 unit per contract`),
    ),
  );
  return { settings, accounts, activities, multipliers, profileErrors };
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

/** `start: null` means since inception (the day before the first activity). */
export async function loadAttributionInput(
  api: HostAPI,
  base: BaseData,
  opts: { accountId?: string; start: string | null; end: string },
  getHistory: (assetId: string) => Promise<Quote[]>,
): Promise<LoadedInput> {
  const { settings, accounts } = base;
  const rawActivities = opts.accountId ? base.activities.filter((a) => a.accountId === opts.accountId) : base.activities;
  const baseCurrency = settings.baseCurrency;
  const excluded = accounts.filter((a) => a.trackingMode === 'HOLDINGS' && (!opts.accountId || a.id === opts.accountId));
  const excludedIds = new Set(excluded.map((a) => a.id));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const accountIds = accounts.filter((a) => (!opts.accountId || a.id === opts.accountId) && !excludedIds.has(a.id)).map((a) => a.id);

  const toDay = makeDayFormatter(settings.timezone, (msg) => api.logger.warn(msg));
  const activities: EngineActivity[] = rawActivities
    .filter((a) => !excludedIds.has(a.accountId) && (a.status == null || a.status === 'POSTED'))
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
  for (const a of rawActivities) {
    if (isCashAsset(a.assetId)) continue;
    // Funds often have a Morningstar id (e.g. 0P0001AF7U) as their symbol; their name reads better.
    const symbol = MORNINGSTAR_ID.test(a.assetSymbol) ? '' : a.assetSymbol;
    names[a.assetId] = symbol || a.assetName || a.assetSymbol || a.assetId;
  }

  const firstDay = activities.reduce((m, a) => (a.date < m ? a.date : m), opts.end);
  const start = opts.start ?? addDays(firstDay, -1);

  // Started now so it overlaps the quote and FX requests; loadTwr never rejects.
  const twr = loadTwr(api, accountIds, start, opts.end);

  const assetIds = activeAssetIds(activities, start, opts.end, base.multipliers);
  const days = daysBetween(start, opts.end);
  const warnings = new Set<string>();
  for (const id of assetIds) if (base.profileErrors[id]) warnings.add(base.profileErrors[id]);
  const fxToBase: Record<string, PricePoint[]> = {};
  const fetchRates = async (currencies: Set<string>) => {
    currencies.delete(baseCurrency);
    const pairs = [...currencies].flatMap((c) => days.map((date) => ({ fromCurrency: c, toCurrency: baseCurrency, date })));
    const chunkPairs: ExchangeRateDateQuery[][] = [];
    for (let i = 0; i < pairs.length; i += FX_CHUNK) chunkPairs.push(pairs.slice(i, i + FX_CHUNK));
    const results = await mapLimit(chunkPairs, IPC_CONCURRENCY, (chunk) => api.exchangeRates.getRatesForDates(chunk));
    for (const r of results.flat()) {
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

  return {
    input: { baseCurrency, start, end: opts.end, activities, quotes, fxToBase, multipliers: base.multipliers },
    excludedAccounts: excluded.map((a) => a.name),
    accountIds,
    warnings: [...warnings],
    names,
    twr: await twr,
  };
}

/**
 * Wealthfolio's own TWR over the same accounts; null if the host can't compute it.
 * Several accounts need the host's account-scope `filter`, which the bridge forwards but the
 * SDK type doesn't declare (the old "TOTAL" pseudo-account id no longer works).
 */
export async function loadTwr(api: HostAPI, accountIds: string[], start: string, end: string): Promise<number | null> {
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
    return r.returns.twr ?? null;
  } catch (e) {
    api.logger.warn(`TWR unavailable for ${accountIds.join(', ')}: ${String(e)}`);
    return null;
  }
}

const makeAbortError = () => Object.assign(new Error('Price re-sync cancelled'), { name: 'AbortError' });

/**
 * Re-download an asset's quote history. `market.sync` only queues a background job on the
 * host, so wait for Wealthfolio's portfolio-update event before reporting completion.
 */
export async function resyncPrices(api: HostAPI, assetId: string, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw makeAbortError();
  let settled = false;
  const unlisteners: UnlistenFn[] = [];
  const safeUnlisten = (u: UnlistenFn) => {
    try {
      u();
    } catch {
      // Ignore listener teardown errors so remaining unlisteners and settlement still run.
    }
  };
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
        return api.market.sync([assetId], true);
      })
      .catch((e: unknown) => finish(() => reject(e)));
  });
}
