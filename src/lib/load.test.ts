import type { ExchangeRateDateQuery, ExchangeRateDateResult, Holding, Quote, SnapshotInfo, UnlistenFn } from '@wealthfolio/addon-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAccount, makeActivity, makeAsset, makeHostApi, makeQuote, makeSettings } from '../test/factories';
import { attribute } from './attribution/attribute';
import { addDays } from './attribution/series';
import {
  calendarDay,
  createFxRateFetcher,
  loadAttributionInput,
  loadBase,
  loadPerformance,
  loadTwr,
  resyncPrices,
  subscribePortfolioUpdates,
} from './load';

afterEach(() => {
  vi.useRealTimers();
});

describe('loadBase', () => {
  it('fetches settings, accounts, and activities, deduplicates active non-cash assets, skips HOLDINGS/non-POSTED, and resolves contract multipliers', async () => {
    const { api, hostApi } = makeHostApi();
    const settings = makeSettings({ baseCurrency: 'SGD' });
    const accounts = [makeAccount({ id: 'a1' }), makeAccount({ id: 'hold', trackingMode: 'HOLDINGS' })];
    const activities = [
      makeActivity({ assetId: '$CASH-SGD' }),
      makeActivity({ assetId: '' }),
      makeActivity({ accountId: 'hold', assetId: 'HOLD_ONLY' }),
      makeActivity({ accountId: 'a1', assetId: 'DRAFT_ONLY', status: 'DRAFT' }),
      makeActivity({ assetId: 'OPT1' }),
      makeActivity({ assetId: 'OPT1' }), // duplicate
      makeActivity({ assetId: 'OPT2' }),
      makeActivity({ assetId: 'OPT3' }),
      makeActivity({ assetId: 'FUT1' }),
      makeActivity({ assetId: 'EQ1' }),
      makeActivity({ assetId: 'BAD' }),
    ];

    api.settings.get.mockResolvedValue(settings);
    api.accounts.getAll.mockResolvedValue(accounts);
    api.activities.getAll.mockResolvedValue(activities);
    api.assets.getProfile.mockImplementation(async (id) => {
      switch (id) {
        case 'OPT1':
          return makeAsset({ id, instrumentType: 'OPTION', metadata: { option: { multiplier: 50 } } });
        case 'OPT2':
          return makeAsset({ id, instrumentType: 'OPTION', metadata: { contractMultiplier: 10 } });
        case 'OPT3':
          return makeAsset({ id, instrumentType: 'OPTION', metadata: { option: { multiplier: 0 } } });
        case 'FUT1':
          return makeAsset({ id, instrumentType: 'FUTURE', metadata: { contractMultiplier: 25 } });
        case 'EQ1':
          return makeAsset({ id, instrumentType: 'EQUITY', metadata: { contractMultiplier: -2 } });
        case 'BAD':
          throw new Error('not found');
        default:
          return makeAsset({ id });
      }
    });

    const base = await loadBase(hostApi);

    expect(base.settings).toBe(settings);
    expect(base.accounts).toBe(accounts);
    expect(base.activities).toBe(activities);
    expect(api.assets.getProfile).toHaveBeenCalledTimes(6);
    expect(api.assets.getProfile).not.toHaveBeenCalledWith('HOLD_ONLY');
    expect(api.assets.getProfile).not.toHaveBeenCalledWith('DRAFT_ONLY');
    expect(base.multipliers).toEqual({
      OPT1: '50',
      OPT2: '10',
      OPT3: '100',
      FUT1: '25',
      EQ1: '1',
    });
    expect(base.profileErrors).toEqual({
      BAD: 'Asset profile for BAD unavailable (Error: not found); valued at 1 unit per contract',
    });
  });

  it('bounds profile fetch concurrency at 8 in-flight calls', async () => {
    const { api, hostApi } = makeHostApi();
    let inFlight = 0;
    let peak = 0;
    const activities = Array.from({ length: 20 }, (_, i) => makeActivity({ accountId: 'a1', assetId: `A${i}` }));
    api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
    api.activities.getAll.mockResolvedValue(activities);
    api.assets.getProfile.mockImplementation(async (id) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight--;
      return makeAsset({ id });
    });

    await loadBase(hostApi);
    expect(api.assets.getProfile).toHaveBeenCalledTimes(20);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
  });
});

describe('loadAttributionInput', () => {
  it('filters accounts, excludes HOLDINGS accounts, scopes profileErrors, filters status and end date, and resolves display names', async () => {
    const { api, hostApi } = makeHostApi();
    const txAccount = makeAccount({ id: 'tx', name: 'Broker', trackingMode: 'TRANSACTIONS' });
    const holdAccount = makeAccount({ id: 'hold', name: 'Manual', trackingMode: 'HOLDINGS' });
    const unsetAccount = makeAccount({ id: 'unset', name: 'Legacy', trackingMode: 'NOT_SET' });
    const activities = [
      makeActivity({
        accountId: 'tx',
        date: new Date(2026, 0, 5),
        assetId: 'AAPL',
        assetSymbol: 'AAPL',
        assetName: 'Apple',
        status: 'POSTED',
      }),
      makeActivity({
        accountId: 'tx',
        date: new Date(2026, 0, 6),
        assetId: 'FUND1',
        assetSymbol: '0P0001AF7U',
        assetName: 'World Fund',
        status: undefined,
      }),
      makeActivity({ accountId: 'tx', date: new Date(2026, 0, 7), assetId: 'FUND2', assetSymbol: '0P0001AF7V', assetName: '' }),
      makeActivity({ accountId: 'tx', date: new Date(2026, 0, 7), assetId: 'NO_SYM', assetSymbol: '', assetName: '' }),
      makeActivity({ accountId: 'tx', date: new Date(2026, 0, 8), assetId: 'DRAFT_ID', assetSymbol: 'DRFT', status: 'DRAFT' }),
      makeActivity({ accountId: 'tx', date: new Date(2026, 0, 15), assetId: 'FUTURE_ID', assetSymbol: 'FUTR', status: 'POSTED' }),
      makeActivity({ accountId: 'hold', date: new Date(2026, 0, 5), assetId: 'HOLD_ID', assetSymbol: 'HLD' }),
      makeActivity({ accountId: 'unset', date: new Date(2026, 0, 5), assetId: 'UNSET_ID', assetSymbol: 'UNS' }),
      makeActivity({ accountId: 'tx', date: new Date(2026, 0, 5), assetId: '$CASH-SGD', assetSymbol: '$CASH-SGD' }),
    ];

    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [txAccount, holdAccount, unsetAccount],
      activities,
      multipliers: { AAPL: '1' },
      assetMeta: {},
      profileErrors: { AAPL: 'profile warn', UNSET_ID: 'unset warn', OTHER: 'other warn' },
    };

    const getHistory = vi.fn(async (id: string): Promise<Quote[]> =>
      id === 'AAPL'
        ? [
            makeQuote({ assetId: 'AAPL', timestamp: '2026-01-05T16:00:00Z', close: 100, currency: 'SGD' }),
            makeQuote({ assetId: 'AAPL', timestamp: '2026-01-20T16:00:00Z', close: 120, currency: 'SGD' }),
          ]
        : [],
    );

    const loaded = await loadAttributionInput(hostApi, base, { start: null, end: '2026-01-10' }, getHistory);

    expect(loaded.excludedAccounts).toEqual(['Manual']);
    expect(loaded.accountIds).toEqual(['tx', 'unset']);
    expect(loaded.input.start).toBe('2026-01-04');
    expect(loaded.input.activities.map((a) => a.assetId)).toEqual(['AAPL', 'FUND1', 'FUND2', 'NO_SYM', 'UNSET_ID', null]);
    expect(loaded.names).toEqual({
      AAPL: 'AAPL',
      FUND1: 'World Fund',
      FUND2: '0P0001AF7V',
      NO_SYM: 'NO_SYM',
      HOLD_ID: 'HLD',
      UNSET_ID: 'UNS',
      DRAFT_ID: 'DRFT',
      FUTURE_ID: 'FUTR',
    });
    expect(loaded.input.quotes).toEqual({
      AAPL: { currency: 'SGD', points: [{ date: '2026-01-05', value: 100 }] },
    });
    expect(loaded.warnings).toEqual(['profile warn', 'unset warn']);
    expect(loaded.twr).toBe(0.05);
    expect(api.exchangeRates.getRatesForDates).not.toHaveBeenCalled();

    // Selecting one active account excludes the other active account's activities and its profile warning.
    const txOnly = await loadAttributionInput(hostApi, base, { accountId: 'tx', start: null, end: '2026-01-10' }, getHistory);
    expect(txOnly.excludedAccounts).toEqual([]);
    expect(txOnly.accountIds).toEqual(['tx']);
    expect(txOnly.input.activities.map((a) => a.assetId)).toEqual(['AAPL', 'FUND1', 'FUND2', 'NO_SYM', null]);
    expect(txOnly.warnings).toEqual(['profile warn']);

    // Selecting a single HOLDINGS account excludes it and yields empty accountIds (twr = null).
    const holdOnly = await loadAttributionInput(hostApi, base, { accountId: 'hold', start: null, end: '2026-01-10' }, getHistory);
    expect(holdOnly.excludedAccounts).toEqual(['Manual']);
    expect(holdOnly.accountIds).toEqual([]);
    expect(holdOnly.input.activities).toEqual([]);
    expect(holdOnly.input.start).toBe('2026-01-09');
    expect(holdOnly.twr).toBeNull();
  });

  it('skips quotes for assets closed before start, drops empty post-filter quotes, and sorts descending quote history', async () => {
    const { api, hostApi } = makeHostApi();
    const activities = [
      makeActivity({ accountId: 'a1', date: new Date(2025, 0, 1), activityType: 'BUY', assetId: 'OLD', quantity: '10', currency: 'SGD' }),
      makeActivity({ accountId: 'a1', date: new Date(2025, 0, 5), activityType: 'SELL', assetId: 'OLD', quantity: '10', currency: 'SGD' }),
      makeActivity({ accountId: 'a1', date: new Date(2025, 0, 2), activityType: 'BUY', assetId: 'FUTQ', quantity: '1', currency: 'SGD' }),
      makeActivity({ accountId: 'a1', date: new Date(2025, 0, 2), activityType: 'BUY', assetId: 'UNSORT', quantity: '1', currency: 'SGD' }),
    ];
    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [makeAccount({ id: 'a1' })],
      activities,
      multipliers: {},
      assetMeta: {},
      profileErrors: { OLD: 'old warn' },
    };
    const getHistory = vi.fn(async (id: string): Promise<Quote[]> => {
      if (id === 'FUTQ') {
        return [makeQuote({ assetId: 'FUTQ', timestamp: '2026-06-01T00:00:00Z', close: 50, currency: 'CHF' })];
      }
      return [
        makeQuote({ assetId: 'UNSORT', timestamp: '2026-01-10T16:00:00Z', close: 20, currency: 'SGD' }),
        makeQuote({ assetId: 'UNSORT', timestamp: '2026-01-10T09:00:00Z', close: 15, currency: 'USD' }),
        makeQuote({ assetId: 'UNSORT', timestamp: '2026-01-05T00:00:00Z', close: 10, currency: 'USD' }),
      ];
    });

    const loaded = await loadAttributionInput(hostApi, base, { start: '2026-01-01', end: '2026-01-15' }, getHistory);

    expect(getHistory).not.toHaveBeenCalledWith('OLD');
    expect(loaded.warnings).toEqual([]);
    expect(attribute(loaded.input).warnings).toEqual(['No prices for FUTQ; valued at 0']);
    expect(loaded.input.quotes.FUTQ).toBeUndefined();
    expect(api.exchangeRates.getRatesForDates).not.toHaveBeenCalled();
    expect(loaded.input.quotes.UNSORT).toEqual({
      currency: 'SGD',
      points: [
        { date: '2026-01-05', value: 10 },
        { date: '2026-01-10', value: 15 },
        { date: '2026-01-10', value: 20 },
      ],
    });
  });

  it('stops dispatching queued getHistory calls after the first rejection', async () => {
    const { hostApi } = makeHostApi();
    const activities = Array.from({ length: 20 }, (_, i) =>
      makeActivity({ accountId: 'a1', date: new Date(2025, 0, 1), activityType: 'BUY', assetId: `A${i}`, quantity: '1', currency: 'SGD' }),
    );
    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [makeAccount({ id: 'a1' })],
      activities,
      multipliers: {},
      assetMeta: {},
      profileErrors: {},
    };
    const getHistory = vi.fn(async (id: string): Promise<Quote[]> => {
      if (id === 'A0') throw new Error('history boom');
      await Promise.resolve();
      return [];
    });

    await expect(loadAttributionInput(hostApi, base, { start: '2026-01-01', end: '2026-01-05' }, getHistory)).rejects.toThrow(
      'history boom',
    );
    await Promise.resolve();
    expect(getHistory.mock.calls.length).toBeLessThan(20);
  });

  it('chunks FX requests at 500 pairs, records missing-rate warnings, and fetches quote-only currencies in pass 2', async () => {
    const { api, hostApi } = makeHostApi();
    const start = '2025-01-01';
    const end = addDays(start, 299); // 300 days inclusive
    const activities = [
      makeActivity({ accountId: 'a1', date: new Date(2025, 0, 1), assetId: 'A1', quantity: '1', currency: 'USD' }),
      makeActivity({ accountId: 'a1', date: new Date(2025, 0, 1), assetId: 'A2', quantity: '1', currency: 'EUR' }),
      makeActivity({ accountId: 'a1', date: new Date(2025, 0, 1), assetId: 'A3', quantity: '1', currency: 'SGD' }),
    ];
    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [makeAccount({ id: 'a1' })],
      activities,
      multipliers: {},
      assetMeta: {},
      profileErrors: {},
    };

    const chunkSizes: number[] = [];
    api.exchangeRates.getRatesForDates.mockImplementation(async (pairs: ExchangeRateDateQuery[]): Promise<ExchangeRateDateResult[]> => {
      chunkSizes.push(pairs.length);
      return pairs.map((p, idx) => {
        if (p.fromCurrency === 'USD' && idx === 0) {
          return { ...p, rate: null, error: 'provider timeout' };
        }
        if (p.fromCurrency === 'EUR' && idx === 0) {
          return { ...p, rate: null, error: null };
        }
        return { ...p, rate: p.fromCurrency === 'GBP' ? 1.7 : 1.35, error: null };
      });
    });

    const getHistory = vi.fn(async (id: string): Promise<Quote[]> => {
      if (id === 'A3') {
        return [makeQuote({ assetId: 'A3', timestamp: '2025-01-02T00:00:00Z', close: 50, currency: 'GBP' })];
      }
      return [];
    });

    const loaded = await loadAttributionInput(hostApi, base, { start, end }, getHistory);

    // Pass 1: USD + EUR = 600 pairs -> chunks of 500 and 100. Pass 2: GBP = 300 pairs.
    expect(chunkSizes).toEqual([500, 100, 300]);
    expect(loaded.warnings).toContain('FX USD/SGD: provider timeout');
    expect(loaded.warnings).toContain('FX EUR/SGD: no rate');
    expect(loaded.input.fxToBase.GBP).toHaveLength(300);
    expect(loaded.input.fxToBase.SGD).toBeUndefined();
  });

  it('fetches FX rates for settlement accountCurrency only when fxRate is finite positive, and maps accountType and isExternal', async () => {
    const { api, hostApi } = makeHostApi();
    const activities = [
      makeActivity({
        accountId: 'eur-acct',
        date: new Date(2026, 0, 5),
        activityType: 'BUY',
        assetId: 'US1',
        currency: 'USD',
        accountCurrency: 'EUR',
        fxRate: '0.90',
      }),
      makeActivity({
        accountId: 'cc-acct',
        date: new Date(2026, 0, 5),
        activityType: 'BUY',
        assetId: 'US2',
        currency: 'USD',
        accountCurrency: 'GBP',
        fxRate: '0',
      }),
      makeActivity({
        accountId: 'cc-acct',
        date: new Date(2026, 0, 5),
        activityType: 'BUY',
        assetId: 'US3',
        currency: 'USD',
        accountCurrency: 'AUD',
        fxRate: null,
      }),
      makeActivity({
        accountId: 'cc-acct',
        date: new Date(2026, 0, 5),
        activityType: 'BUY',
        assetId: 'US4',
        currency: 'USD',
        accountCurrency: 'CAD',
        fxRate: 'Infinity',
      }),
      makeActivity({
        accountId: 'cc-acct',
        date: new Date(2026, 0, 5),
        activityType: 'BUY',
        assetId: 'US5',
        currency: 'USD',
        accountCurrency: 'JPY',
        fxRate: 'abc',
      }),
      makeActivity({
        accountId: 'cc-acct',
        date: new Date(2026, 0, 5),
        activityType: 'CREDIT',
        assetId: '$CASH-USD',
        amount: '10',
        currency: 'USD',
        metadata: { flow: { is_external: true } },
      }),
      makeActivity({
        accountId: 'eur-acct',
        date: new Date(2026, 0, 5),
        activityType: 'CREDIT',
        assetId: '$CASH-USD',
        amount: '5',
        currency: 'USD',
        metadata: { flow: { is_external: false } },
      }),
    ];
    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [makeAccount({ id: 'eur-acct', accountType: 'SECURITIES' }), makeAccount({ id: 'cc-acct', accountType: 'CREDIT_CARD' })],
      activities,
      multipliers: {},
      assetMeta: {},
      profileErrors: {},
    };
    const requestedCurrencies = new Set<string>();
    api.exchangeRates.getRatesForDates.mockImplementation(async (pairs) => {
      for (const p of pairs) requestedCurrencies.add(p.fromCurrency);
      return pairs.map((p) => ({ ...p, rate: 1.5, error: null }));
    });

    const loaded = await loadAttributionInput(hostApi, base, { start: '2026-01-04', end: '2026-01-06' }, async () => []);

    expect([...requestedCurrencies].sort()).toEqual(['EUR', 'USD']);
    expect(loaded.input.activities[0]).toMatchObject({ accountType: 'SECURITIES', isExternal: undefined });
    expect(loaded.input.activities[5]).toMatchObject({ accountType: 'CREDIT_CARD', isExternal: true });
    expect(loaded.input.activities[6]).toMatchObject({ accountType: 'SECURITIES', isExternal: false });
  });

  it('resolves activity dates in settings.timezone, preserves date-only strings, filters across end, and falls back on invalid timezone', async () => {
    const { api, hostApi } = makeHostApi();
    const activities = [
      makeActivity({ accountId: 'a1', date: '2026-01-05' as unknown as Date, assetId: 'D1', currency: 'SGD' }),
      makeActivity({ accountId: 'a1', date: new Date('2026-01-01T01:00:00Z'), assetId: 'D2', currency: 'SGD' }),
    ];
    const mkBase = (timezone?: string) => ({
      settings: makeSettings({ baseCurrency: 'SGD', timezone }),
      accounts: [makeAccount({ id: 'a1' })],
      activities,
      multipliers: {},
      assetMeta: {},
      profileErrors: {},
    });

    expect(calendarDay(new Date('2026-01-01T01:00:00Z'), 'America/Los_Angeles')).toBe('2025-12-31');
    expect(calendarDay(new Date('2026-01-01T01:00:00Z'), 'Asia/Singapore')).toBe('2026-01-01');

    const la = await loadAttributionInput(
      hostApi,
      mkBase('America/Los_Angeles'),
      { start: '2025-12-30', end: '2026-01-10' },
      async () => [],
    );
    expect(la.input.activities.map((a) => a.date)).toEqual(['2026-01-05', '2025-12-31']);

    const sg = await loadAttributionInput(hostApi, mkBase('Asia/Singapore'), { start: '2025-12-30', end: '2026-01-10' }, async () => []);
    expect(sg.input.activities.map((a) => a.date)).toEqual(['2026-01-05', '2026-01-01']);

    // Activity shifted across opts.end boundary: included in LA (2025-12-31), excluded in SG (2026-01-01).
    const laYearEnd = await loadAttributionInput(
      hostApi,
      mkBase('America/Los_Angeles'),
      { start: '2025-12-30', end: '2025-12-31' },
      async () => [],
    );
    expect(laYearEnd.input.activities.map((a) => a.assetId)).toEqual(['D2']);

    const sgYearEnd = await loadAttributionInput(
      hostApi,
      mkBase('Asia/Singapore'),
      { start: '2025-12-30', end: '2025-12-31' },
      async () => [],
    );
    expect(sgYearEnd.input.activities).toEqual([]);

    const bad = await loadAttributionInput(hostApi, mkBase('Not/A_Zone'), { start: '2025-12-30', end: '2026-01-10' }, async () => []);
    expect(bad.input.activities[0].date).toBe('2026-01-05');
    expect(api.logger.warn).toHaveBeenCalledWith('Invalid timezone "Not/A_Zone"; falling back to local timezone');
  });

  it('propagates accountId onto mapped EngineActivity entries', async () => {
    const { api, hostApi } = makeHostApi();
    api.activities.getAll.mockResolvedValue([makeActivity({ accountId: 'acct-42', assetId: 'AAPL', date: new Date(2026, 0, 5) })]);
    const base = await loadBase(hostApi);
    const loaded = await loadAttributionInput(hostApi, base, { start: '2026-01-01', end: '2026-01-10' }, async () => []);
    expect(loaded.input.activities[0].accountId).toBe('acct-42');
  });
});

describe('loadTwr', () => {
  it('returns null without calling host when accountIds is empty', async () => {
    const { api, hostApi } = makeHostApi();
    expect(await loadTwr(hostApi, [], '2026-01-01', '2026-01-10')).toBeNull();
    expect(api.performance.calculateSummary).not.toHaveBeenCalled();
  });

  it('uses direct accountId for a single account and filter for multiple accounts', async () => {
    const { api, hostApi } = makeHostApi();
    api.performance.calculateSummary.mockResolvedValueOnce({ returns: { twr: 0.12 } } as never);
    expect(await loadTwr(hostApi, ['a1'], '2026-01-01', '2026-01-10')).toBe(0.12);
    expect(api.performance.calculateSummary).toHaveBeenLastCalledWith({
      itemType: 'account',
      itemId: 'a1',
      startDate: '2026-01-01',
      endDate: '2026-01-10',
    });

    api.performance.calculateSummary.mockResolvedValueOnce({ returns: { twr: undefined } } as never);
    expect(await loadTwr(hostApi, ['a1', 'a2'], '2026-01-01', '2026-01-10')).toBeNull();
    expect(api.performance.calculateSummary).toHaveBeenLastCalledWith({
      itemType: 'account',
      itemId: 'portfolio-insights:scope',
      startDate: '2026-01-01',
      endDate: '2026-01-10',
      filter: { type: 'accounts', accountIds: ['a1', 'a2'] },
    });
  });

  it('logs a warning and returns null when calculateSummary rejects', async () => {
    const { api, hostApi } = makeHostApi();
    api.performance.calculateSummary.mockRejectedValue(new Error('boom'));
    expect(await loadTwr(hostApi, ['a1'], '2026-01-01', '2026-01-10')).toBeNull();
    expect(api.logger.warn).toHaveBeenCalledWith('TWR unavailable for a1: Error: boom');
  });
});

describe('resyncPrices', () => {
  it('registers listeners before calling market.sync, resolves on updateComplete, and unlistens', async () => {
    const { api, hostApi } = makeHostApi();
    const order: string[] = [];
    const unlistenComplete = vi.fn();
    const unlistenError = vi.fn();
    let emitComplete: (() => void) | undefined;

    api.events.portfolio.onUpdateComplete.mockImplementation(async (cb) => {
      order.push('onUpdateComplete');
      emitComplete = () => cb({ event: 'complete', payload: undefined } as never);
      return unlistenComplete;
    });
    api.events.portfolio.onUpdateError.mockImplementation(async () => {
      order.push('onUpdateError');
      return unlistenError;
    });
    api.market.sync.mockImplementation(async () => {
      order.push('sync');
      emitComplete?.();
    });

    await resyncPrices(hostApi, 'AAPL');

    expect(order).toEqual(['onUpdateComplete', 'onUpdateError', 'sync']);
    expect(api.market.sync).toHaveBeenCalledWith(['AAPL'], true);
    expect(unlistenComplete).toHaveBeenCalledTimes(1);
    expect(unlistenError).toHaveBeenCalledTimes(1);
  });

  it('rejects with event payload on updateError and unlistens', async () => {
    const { api, hostApi } = makeHostApi();
    const unlistenComplete = vi.fn();
    const unlistenError = vi.fn();
    let emitError: ((payload: unknown) => void) | undefined;

    api.events.portfolio.onUpdateComplete.mockResolvedValue(unlistenComplete);
    api.events.portfolio.onUpdateError.mockImplementation(async (cb) => {
      emitError = (payload) => cb({ event: 'error', payload } as never);
      return unlistenError;
    });
    api.market.sync.mockImplementation(async () => {
      emitError?.('rate limited');
    });

    await expect(resyncPrices(hostApi, 'AAPL')).rejects.toThrow('rate limited');
    expect(unlistenComplete).toHaveBeenCalledTimes(1);
    expect(unlistenError).toHaveBeenCalledTimes(1);
  });

  it('cleans up succeeded listener and skips market.sync when the second subscription fails', async () => {
    const { api, hostApi } = makeHostApi();
    const unlistenComplete = vi.fn();

    api.events.portfolio.onUpdateComplete.mockResolvedValue(unlistenComplete);
    api.events.portfolio.onUpdateError.mockRejectedValue(new Error('subscribe failed'));

    await expect(resyncPrices(hostApi, 'AAPL')).rejects.toThrow('subscribe failed');
    expect(unlistenComplete).toHaveBeenCalledTimes(1);
    expect(api.market.sync).not.toHaveBeenCalled();
  });

  it('immediately unlistens late listeners and skips market.sync when timeout fires before subscribe resolves', async () => {
    vi.useFakeTimers();
    const { api, hostApi } = makeHostApi();
    const unlistenComplete = vi.fn();
    const unlistenError = vi.fn();
    let resolveComplete!: (u: UnlistenFn) => void;
    let resolveError!: (u: UnlistenFn) => void;

    api.events.portfolio.onUpdateComplete.mockReturnValue(new Promise((r) => (resolveComplete = r)));
    api.events.portfolio.onUpdateError.mockReturnValue(new Promise((r) => (resolveError = r)));

    const promise = resyncPrices(hostApi, 'AAPL');
    const expectation = expect(promise).rejects.toThrow('Wealthfolio did not finish the price sync in time');
    await vi.advanceTimersByTimeAsync(120_000);
    await expectation;

    resolveComplete(unlistenComplete);
    resolveError(unlistenError);
    await Promise.resolve();
    await Promise.resolve();

    expect(unlistenComplete).toHaveBeenCalledTimes(1);
    expect(unlistenError).toHaveBeenCalledTimes(1);
    expect(api.market.sync).not.toHaveBeenCalled();
  });

  it('rejects immediately if pre-aborted and cleans up listeners when aborted mid-flight', async () => {
    const { api, hostApi } = makeHostApi();
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(resyncPrices(hostApi, 'AAPL', preAborted.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(api.events.portfolio.onUpdateComplete).not.toHaveBeenCalled();

    const controller = new AbortController();
    const unlistenComplete = vi.fn();
    const unlistenError = vi.fn();
    api.events.portfolio.onUpdateComplete.mockResolvedValue(unlistenComplete);
    api.events.portfolio.onUpdateError.mockResolvedValue(unlistenError);
    api.market.sync.mockImplementation(async () => {
      controller.abort();
    });

    await expect(resyncPrices(hostApi, 'AAPL', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(unlistenComplete).toHaveBeenCalledTimes(1);
    expect(unlistenError).toHaveBeenCalledTimes(1);
  });

  it('times out after 120 seconds and unlistens', async () => {
    vi.useFakeTimers();
    const { api, hostApi } = makeHostApi();
    const unlistenComplete = vi.fn();
    const unlistenError = vi.fn();

    api.events.portfolio.onUpdateComplete.mockResolvedValue(unlistenComplete);
    api.events.portfolio.onUpdateError.mockResolvedValue(unlistenError);
    api.market.sync.mockResolvedValue(undefined);

    const promise = resyncPrices(hostApi, 'AAPL');
    const expectation = expect(promise).rejects.toThrow('Wealthfolio did not finish the price sync in time');
    await vi.advanceTimersByTimeAsync(120_000);
    await expectation;

    expect(unlistenComplete).toHaveBeenCalledTimes(1);
    expect(unlistenError).toHaveBeenCalledTimes(1);
  });

  it('rejects and unlistens when market.sync throws', async () => {
    const { api, hostApi } = makeHostApi();
    const unlistenComplete = vi.fn();
    const unlistenError = vi.fn();

    api.events.portfolio.onUpdateComplete.mockResolvedValue(unlistenComplete);
    api.events.portfolio.onUpdateError.mockResolvedValue(unlistenError);
    api.market.sync.mockRejectedValue(new Error('sync failed'));

    await expect(resyncPrices(hostApi, 'AAPL')).rejects.toThrow('sync failed');
    expect(unlistenComplete).toHaveBeenCalledTimes(1);
    expect(unlistenError).toHaveBeenCalledTimes(1);
  });

  it('cleans up remaining listeners when an unlistener throws and handles synchronous subscribe throws', async () => {
    const { api, hostApi } = makeHostApi();
    const unlistenComplete = vi.fn(() => {
      throw new Error('unlisten boom');
    });
    const unlistenError = vi.fn();
    api.events.portfolio.onUpdateComplete.mockResolvedValue(unlistenComplete);
    api.events.portfolio.onUpdateError.mockResolvedValue(unlistenError);
    api.market.sync.mockRejectedValue(new Error('sync failed'));

    await expect(resyncPrices(hostApi, 'AAPL')).rejects.toThrow('sync failed');
    expect(unlistenComplete).toHaveBeenCalledTimes(1);
    expect(unlistenError).toHaveBeenCalledTimes(1);

    const unlistenSync = vi.fn();
    api.events.portfolio.onUpdateComplete.mockResolvedValue(unlistenSync);
    api.events.portfolio.onUpdateError.mockImplementation(() => {
      throw new Error('sync throw');
    });
    api.market.sync.mockClear();

    await expect(resyncPrices(hostApi, 'AAPL')).rejects.toThrow('sync throw');
    await Promise.resolve();
    expect(unlistenSync).toHaveBeenCalledTimes(1);
    expect(api.market.sync).not.toHaveBeenCalled();
  });

  it('ignores throws from late unlisteners after timeout and normalizes mixed ISO timestamps for same-instant ordering', async () => {
    vi.useFakeTimers();
    const { api, hostApi } = makeHostApi();
    const lateThrowingUnlisten = vi.fn(() => {
      throw new Error('late unlisten boom');
    });
    let resolveComplete!: (u: UnlistenFn) => void;
    api.events.portfolio.onUpdateComplete.mockReturnValue(new Promise((r) => (resolveComplete = r)));
    api.events.portfolio.onUpdateError.mockResolvedValue(() => {});

    const p = resyncPrices(hostApi, 'AAPL');
    const rej = expect(p).rejects.toThrow('Wealthfolio did not finish the price sync in time');
    await vi.advanceTimersByTimeAsync(120_000);
    await rej;
    resolveComplete(lateThrowingUnlisten);
    await Promise.resolve();
    await Promise.resolve();
    expect(lateThrowingUnlisten).toHaveBeenCalledTimes(1);
    vi.useRealTimers();

    // Mixed-format same-instant timestamps (.000Z vs Z) normalize to UTC ISO so OPTION_EXPIRY falls through to rank 4.
    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [makeAccount({ id: 'a1' })],
      activities: [
        makeActivity({
          accountId: 'a1',
          date: '2026-01-06T00:00:00.000Z' as unknown as Date,
          activityType: 'ADJUSTMENT',
          subtype: 'OPTION_EXPIRY',
          assetId: 'OPT',
          quantity: '1',
          currency: 'SGD',
        }),
        makeActivity({
          accountId: 'a1',
          date: '2026-01-06T00:00:00Z' as unknown as Date,
          activityType: 'BUY',
          assetId: 'OPT',
          quantity: '1',
          unitPrice: '5',
          currency: 'SGD',
        }),
        makeActivity({
          accountId: 'a1',
          date: '2026-01-06T09:00:00-05:00' as unknown as Date, // 14:00:00Z
          activityType: 'BUY',
          assetId: 'EQ_OFF',
          quantity: '1',
          unitPrice: '10',
          currency: 'SGD',
        }),
        makeActivity({
          accountId: 'a1',
          date: '2026-01-06T12:00:00Z' as unknown as Date, // 12:00:00Z
          activityType: 'BUY',
          assetId: 'EQ_OFF',
          quantity: '1',
          unitPrice: '10',
          currency: 'SGD',
        }),
        makeActivity({
          accountId: 'a1',
          date: '2026-01-07' as unknown as Date,
          createdAt: 'not-a-timestamp' as unknown as Date,
          activityType: 'DEPOSIT',
          assetId: '$CASH-SGD',
          amount: '10',
          currency: 'SGD',
        }),
      ],
      multipliers: {},
      assetMeta: {},
      profileErrors: {},
    };
    const loaded = await loadAttributionInput(hostApi, base, { start: '2026-01-05', end: '2026-01-10' }, async (id) =>
      id === 'OPT'
        ? [makeQuote({ assetId: 'OPT', timestamp: '2026-01-06T00:00:00Z', close: 5, currency: 'SGD' })]
        : [makeQuote({ assetId: 'EQ_OFF', timestamp: '2026-01-06T00:00:00Z', close: 10, currency: 'SGD' })],
    );
    expect(loaded.input.activities[0].timestamp).toBe('2026-01-06T00:00:00.000Z');
    expect(loaded.input.activities[1].timestamp).toBe('2026-01-06T00:00:00.000Z');
    expect(loaded.input.activities[2].timestamp).toBe('2026-01-06T14:00:00.000Z');
    expect(loaded.input.activities[4].createdAt).toBe('not-a-timestamp');
    const res = attribute(loaded.input);
    expect(res.lines.find((l) => l.key === 'asset:OPT')?.endValue.toNumber()).toBe(0);
    expect(res.lines.find((l) => l.key === 'asset:OPT')?.gain.toNumber()).toBe(-5);
  });

  it('batches multiple assetIds in a single market.sync call and skips empty arrays', async () => {
    const { api, hostApi } = makeHostApi();
    await resyncPrices(hostApi, []);
    await resyncPrices(hostApi, [' ', '']);
    await resyncPrices(hostApi, ' ');
    expect(api.events.portfolio.onUpdateComplete).not.toHaveBeenCalled();
    expect(api.market.sync).not.toHaveBeenCalled();

    let emit!: () => void;
    api.events.portfolio.onUpdateComplete.mockImplementation(async (cb) => {
      emit = () => cb({ payload: undefined } as never);
      return () => {};
    });
    const p = resyncPrices(hostApi, ['A', 'B', 'A', '']);
    await vi.waitFor(() => expect(api.market.sync).toHaveBeenCalledWith(['A', 'B'], true));
    emit();
    await p;
  });
});

describe('subscribePortfolioUpdates', () => {
  it('ignores suppressed updates and safely unlistens when resolved after teardown', async () => {
    const { api, hostApi } = makeHostApi();
    let resolveListen!: (u: () => void) => void;
    const unlisten = vi.fn();
    let cb!: () => void;
    api.events.portfolio.onUpdateComplete.mockImplementation((handler) => {
      cb = () => handler({ payload: undefined } as never);
      return new Promise((r) => {
        resolveListen = r;
      });
    });

    let suppressed = true;
    const onUpdate = vi.fn();
    const stop = subscribePortfolioUpdates(hostApi, onUpdate, () => suppressed);
    cb();
    expect(onUpdate).not.toHaveBeenCalled();
    suppressed = false;
    cb();
    expect(onUpdate).toHaveBeenCalledTimes(1);

    stop();
    cb();
    expect(onUpdate).toHaveBeenCalledTimes(1);
    resolveListen(unlisten);
    await Promise.resolve();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it('handles synchronous throw, rejected subscription, and throwing unlistener without leaking unhandled rejections', async () => {
    const { api, hostApi } = makeHostApi();

    api.events.portfolio.onUpdateComplete.mockImplementationOnce(() => {
      throw new Error('sync subscribe error');
    });
    const stopSyncThrow = subscribePortfolioUpdates(hostApi, vi.fn(), () => false);
    expect(() => stopSyncThrow()).not.toThrow();

    api.events.portfolio.onUpdateComplete.mockRejectedValueOnce(new Error('async subscribe error'));
    const stopAsyncReject = subscribePortfolioUpdates(hostApi, vi.fn(), () => false);
    await Promise.resolve();
    await Promise.resolve();
    expect(() => stopAsyncReject()).not.toThrow();

    const throwingUnlisten = vi.fn(() => {
      throw new Error('teardown boom');
    });
    api.events.portfolio.onUpdateComplete.mockResolvedValueOnce(throwingUnlisten);
    const stopTeardownThrow = subscribePortfolioUpdates(hostApi, vi.fn(), () => false);
    await Promise.resolve();
    expect(() => stopTeardownThrow()).not.toThrow();
    expect(() => stopTeardownThrow()).not.toThrow();
    expect(throwingUnlisten).toHaveBeenCalledTimes(1);
  });
});

describe('createFxRateFetcher', () => {
  it('fetches only missing dates when expanding from 1M to 1Y and clears on attribution invalidation', async () => {
    const { api, hostApi, queryClient } = makeHostApi();
    api.exchangeRates.getRatesForDates.mockImplementation(async (pairs) => pairs.map((p) => ({ ...p, rate: 1.35, error: null })));
    const fetcher = createFxRateFetcher(hostApi, queryClient);

    const jan = ['2026-01-05', '2026-01-06'];
    const r1 = await fetcher('USD', 'SGD', jan);
    expect(r1).toHaveLength(2);
    expect(api.exchangeRates.getRatesForDates).toHaveBeenCalledTimes(1);

    const expanded = ['2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06'];
    const r2 = await fetcher('USD', 'SGD', expanded);
    expect(r2.map((x) => x.date)).toEqual(expanded);
    const secondCallPairs = api.exchangeRates.getRatesForDates.mock.calls[1][0];
    expect(secondCallPairs.map((p) => p.date)).toEqual(['2026-01-03', '2026-01-04']);

    await queryClient.invalidateQueries({ queryKey: ['portfolio-insights', 'attribution'] });
    const r3 = await fetcher('USD', 'SGD', jan);
    expect(r3).toHaveLength(2);
    expect(api.exchangeRates.getRatesForDates).toHaveBeenCalledTimes(3);
  });

  it('does not cache null/error rates, serves full cache hits without IPC, handles empty dates, and expires after staleTime', async () => {
    vi.useFakeTimers();
    const { api, hostApi, queryClient } = makeHostApi();
    const fetcher = createFxRateFetcher(hostApi, queryClient);

    expect(await fetcher('USD', 'SGD', [])).toEqual([]);
    expect(api.exchangeRates.getRatesForDates).not.toHaveBeenCalled();

    // First call: d1 succeeds, d2 fails transiently with null rate.
    api.exchangeRates.getRatesForDates.mockResolvedValueOnce([
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-05', rate: 1.35, error: null },
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-06', rate: null, error: 'timeout' },
    ]);
    const r1 = await fetcher('USD', 'SGD', ['2026-01-05', '2026-01-06']);
    expect(r1).toEqual([
      { date: '2026-01-05', rate: 1.35, error: null },
      { date: '2026-01-06', rate: null, error: 'timeout' },
    ]);

    // Second call: only d2 should be retried since d1 is cached and d2 was not cached.
    api.exchangeRates.getRatesForDates.mockResolvedValueOnce([
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-06', rate: 1.36, error: null },
    ]);
    const r2 = await fetcher('USD', 'SGD', ['2026-01-05', '2026-01-06']);
    expect(r2).toEqual([
      { date: '2026-01-05', rate: 1.35, error: null },
      { date: '2026-01-06', rate: 1.36, error: null },
    ]);
    expect(api.exchangeRates.getRatesForDates.mock.calls[1][0].map((p) => p.date)).toEqual(['2026-01-06']);

    // Full cache hit avoids IPC completely.
    const r3 = await fetcher('USD', 'SGD', ['2026-01-06', '2026-01-05']);
    expect(r3.map((x) => x.date)).toEqual(['2026-01-06', '2026-01-05']);
    expect(api.exchangeRates.getRatesForDates).toHaveBeenCalledTimes(2);

    // After 5 minutes staleTime, cached map is treated as stale and refetches all requested dates.
    vi.advanceTimersByTime(5 * 60_000);
    api.exchangeRates.getRatesForDates.mockResolvedValueOnce([
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-05', rate: 1.37, error: null },
    ]);
    const r4 = await fetcher('USD', 'SGD', ['2026-01-05']);
    expect(r4).toEqual([{ date: '2026-01-05', rate: 1.37, error: null }]);
    expect(api.exchangeRates.getRatesForDates).toHaveBeenCalledTimes(3);
  });

  it('does not write an empty cache entry when all requested rates return null', async () => {
    const { api, hostApi, queryClient } = makeHostApi();
    api.exchangeRates.getRatesForDates.mockResolvedValue([
      { fromCurrency: 'EUR', toCurrency: 'SGD', date: '2026-01-05', rate: null, error: 'offline' },
    ]);
    const fetcher = createFxRateFetcher(hostApi, queryClient);

    const r1 = await fetcher('EUR', 'SGD', ['2026-01-05']);
    expect(r1).toEqual([{ date: '2026-01-05', rate: null, error: 'offline' }]);
    expect(queryClient.getQueryData(['portfolio-insights', 'attribution', 'fx', 'SGD', 'EUR'])).toBeUndefined();
  });

  it('uses an injected FxRateFetcher in loadAttributionInput and records warnings for null rates', async () => {
    const { api, hostApi } = makeHostApi();
    api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
    api.activities.getAll.mockResolvedValue([
      makeActivity({ accountId: 'a1', assetId: 'US1', currency: 'USD', date: new Date(2026, 0, 5) }),
    ]);
    const base = await loadBase(hostApi);
    const customFx = vi.fn(async (_from: string, _to: string, dates: string[]) =>
      dates.map((date, i) =>
        i === 0 ? { date, rate: null, error: 'gap' } : i === 1 ? { date, rate: null, error: null } : { date, rate: 1.35, error: null },
      ),
    );

    const loaded = await loadAttributionInput(
      hostApi,
      base,
      { accountIds: [], accountId: 'a1', start: '2026-01-04', end: '2026-01-06' },
      async () => [],
      customFx,
    );

    expect(api.exchangeRates.getRatesForDates).not.toHaveBeenCalled();
    expect(customFx).toHaveBeenCalledWith('USD', 'SGD', ['2026-01-04', '2026-01-05', '2026-01-06']);
    expect(loaded.warnings).toContain('FX USD/SGD: gap');
    expect(loaded.warnings).toContain('FX USD/SGD: no rate');
    expect(loaded.input.fxToBase.USD).toEqual([{ date: '2026-01-06', value: 1.35 }]);
  });

  it('skips cache writes and keeps isInvalidated when invalidated mid-flight, including when a post-invalidation fetch finishes first', async () => {
    const { api, hostApi, queryClient } = makeHostApi();
    const key = ['portfolio-insights', 'attribution', 'fx', 'SGD', 'USD'];
    const fetcher = createFxRateFetcher(hostApi, queryClient);

    // Seed cache with d1.
    api.exchangeRates.getRatesForDates.mockResolvedValueOnce([
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-05', rate: 1.35, error: null },
    ]);
    await fetcher('USD', 'SGD', ['2026-01-05']);

    // Case A: d2 fetch starts, invalidation fires mid-flight, d2 resolves stale.
    let resolveStaleA!: (rows: ExchangeRateDateResult[]) => void;
    api.exchangeRates.getRatesForDates.mockReturnValueOnce(new Promise((r) => (resolveStaleA = r)));
    const inFlightA = fetcher('USD', 'SGD', ['2026-01-05', '2026-01-06']);
    await queryClient.invalidateQueries({ queryKey: ['portfolio-insights', 'attribution'] });
    resolveStaleA([{ fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-06', rate: 1.31, error: null }]);
    const resA = await inFlightA;
    // Caller still receives its result, but cache stays invalidated without pre-invalidation d2.
    expect(resA).toEqual([
      { date: '2026-01-05', rate: 1.35, error: null },
      { date: '2026-01-06', rate: 1.31, error: null },
    ]);
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(key)).toEqual({ '2026-01-05': { rate: 1.35, error: null } });

    // Case B: stale fetch starts before invalidation, post-invalidation fetch finishes first and clears isInvalidated.
    let resolveStaleB!: (rows: ExchangeRateDateResult[]) => void;
    api.exchangeRates.getRatesForDates.mockReturnValueOnce(new Promise((r) => (resolveStaleB = r)));
    const staleB = fetcher('USD', 'SGD', ['2026-01-05', '2026-01-06']);
    await queryClient.invalidateQueries({ queryKey: ['portfolio-insights', 'attribution'] });

    api.exchangeRates.getRatesForDates.mockResolvedValueOnce([
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-05', rate: 1.4, error: null },
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-06', rate: 1.41, error: null },
    ]);
    await fetcher('USD', 'SGD', ['2026-01-05', '2026-01-06']);

    resolveStaleB([
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-05', rate: 1.2, error: null },
      { fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-06', rate: 1.21, error: null },
    ]);
    await staleB;

    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryData(key)).toEqual({
      '2026-01-05': { rate: 1.4, error: null },
      '2026-01-06': { rate: 1.41, error: null },
    });

    // Case C: non-invalidated concurrent disjoint fetches merge cleanly.
    api.exchangeRates.getRatesForDates
      .mockResolvedValueOnce([{ fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-07', rate: 1.42, error: null }])
      .mockResolvedValueOnce([{ fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-08', rate: 1.43, error: null }]);
    await Promise.all([fetcher('USD', 'SGD', ['2026-01-07']), fetcher('USD', 'SGD', ['2026-01-08'])]);
    expect(queryClient.getQueryData(key)).toEqual({
      '2026-01-05': { rate: 1.4, error: null },
      '2026-01-06': { rate: 1.41, error: null },
      '2026-01-07': { rate: 1.42, error: null },
      '2026-01-08': { rate: 1.43, error: null },
    });

    // Case D: removeQueries mid-flight does not resurrect the removed entry.
    let resolveRemoved!: (rows: ExchangeRateDateResult[]) => void;
    api.exchangeRates.getRatesForDates.mockReturnValueOnce(new Promise((r) => (resolveRemoved = r)));
    const removedFlight = fetcher('USD', 'SGD', ['2026-01-09']);
    queryClient.removeQueries({ queryKey: ['portfolio-insights', 'attribution'] });
    resolveRemoved([{ fromCurrency: 'USD', toCurrency: 'SGD', date: '2026-01-09', rate: 1.44, error: null }]);
    await removedFlight;
    expect(queryClient.getQueryData(key)).toBeUndefined();
  });

  it('caps total concurrent getRatesForDates IPC calls at 8 across multiple currencies and chunks', async () => {
    const { api, hostApi, queryClient } = makeHostApi();
    const currencies = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'CAD', 'NZD', 'HKD', 'SEK'];
    api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
    api.activities.getAll.mockResolvedValue(
      currencies.map((currency, i) => makeActivity({ accountId: 'a1', assetId: `A${i}`, currency, date: new Date(2025, 0, 2) })),
    );
    const base = await loadBase(hostApi);

    let inFlight = 0;
    let peak = 0;
    api.exchangeRates.getRatesForDates.mockImplementation(async (pairs) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return pairs.map((p) => ({ ...p, rate: 1.25, error: null }));
    });

    const fetcher = createFxRateFetcher(hostApi, queryClient);
    const start = '2025-01-01';
    const end = addDays(start, 599); // 600 days -> 2 chunks per currency -> 20 chunks total
    const loaded = await loadAttributionInput(hostApi, base, { start, end }, async () => [], fetcher);

    expect(api.exchangeRates.getRatesForDates).toHaveBeenCalledTimes(20);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
    expect(loaded.input.fxToBase.SEK).toHaveLength(600);
  });
});

it('extracts full PerformanceMetricsSummary, assetMeta, fullNames, and filters by accountIds[]', async () => {
  const { api, hostApi } = makeHostApi();
  api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' }), makeAccount({ id: 'a2' }), makeAccount({ id: 'a3' })]);
  api.activities.getAll.mockResolvedValue([
    makeActivity({ accountId: 'a1', assetId: 'AAPL', assetSymbol: 'AAPL', assetName: 'Apple Inc.', date: new Date(2026, 0, 5) }),
    makeActivity({ accountId: 'a2', assetId: 'MSFT', assetSymbol: 'MSFT', assetName: 'Microsoft Corp.', date: new Date(2026, 0, 5) }),
    makeActivity({ accountId: 'a2', assetId: 'SAME', assetSymbol: 'SAME', assetName: 'SAME', date: new Date(2026, 0, 5) }),
    makeActivity({ accountId: 'a2', assetId: 'FUND', assetSymbol: '0P0001AF7U', assetName: 'World Fund', date: new Date(2026, 0, 5) }),
    makeActivity({ accountId: 'a3', assetId: 'GOOG', assetSymbol: 'GOOG', assetName: 'Alphabet Inc.', date: new Date(2026, 0, 5) }),
  ]);
  api.performance.calculateSummary.mockResolvedValue({
    returns: { twr: 0.12, annualizedTwr: 0.11, irr: 0.1, annualizedIrr: 0.09 },
    risk: { volatility: 0.15, maxDrawdown: -0.08, peakDate: '2026-01-02', troughDate: '2026-01-10', recoveryDate: null },
  } as Awaited<ReturnType<typeof hostApi.performance.calculateSummary>>);

  const base = await loadBase(hostApi);
  expect(base.assetMeta.AAPL).toEqual({ instrumentType: 'EQUITY', kind: 'INVESTMENT' });

  const loaded = await loadAttributionInput(
    hostApi,
    base,
    { accountIds: ['a1', 'a2'], start: '2026-01-01', end: '2026-01-10' },
    async () => [],
  );
  expect(loaded.accountIds).toEqual(['a1', 'a2']);
  expect(loaded.fullNames).toEqual({ AAPL: 'Apple Inc.', MSFT: 'Microsoft Corp.' });
  expect(loaded.twr).toBe(0.12);
  expect(loaded.performance).toEqual({
    twr: 0.12,
    annualizedTwr: 0.11,
    irr: 0.1,
    annualizedIrr: 0.09,
    returnOnCost: null,
    twrUnavailableReason: null,
    volatility: 0.15,
    maxDrawdown: -0.08,
    peakDate: '2026-01-02',
    troughDate: '2026-01-10',
    recoveryDate: null,
  });

  // Missing risk section safely yields null risk fields.
  api.performance.calculateSummary.mockResolvedValueOnce({ returns: { twr: 0.03 } } as never);
  expect(await loadPerformance(hostApi, ['a1'], '2026-01-01', '2026-01-10')).toEqual({
    twr: 0.03,
    annualizedTwr: null,
    irr: null,
    annualizedIrr: null,
    returnOnCost: null,
    twrUnavailableReason: null,
    volatility: null,
    maxDrawdown: null,
    peakDate: null,
    troughDate: null,
    recoveryDate: null,
  });

  // Non-finite values and empty strings normalize to null; numeric strings coerce to numbers.
  api.performance.calculateSummary.mockResolvedValueOnce({
    returns: { twr: Number.NaN, annualizedTwr: Number.POSITIVE_INFINITY, irr: '', annualizedIrr: '0.075' },
    risk: { volatility: 'invalid', maxDrawdown: Number.NEGATIVE_INFINITY },
  } as never);
  expect(await loadPerformance(hostApi, ['a1'], '2026-01-01', '2026-01-10')).toEqual({
    twr: null,
    annualizedTwr: null,
    irr: null,
    annualizedIrr: 0.075,
    returnOnCost: null,
    twrUnavailableReason: null,
    volatility: null,
    maxDrawdown: null,
    peakDate: null,
    troughDate: null,
    recoveryDate: null,
  });

  // Wealthfolio 3.14+ nested returns views (twr and moneyWeighted).
  api.performance.calculateSummary.mockResolvedValueOnce({
    returns: {
      twr: { period: 0.0988, annualized: 0.0992 },
      moneyWeighted: { period: 0.095, annualized: 0.0955 },
      returnOnCost: { period: 0.1 },
    },
    risk: { volatility: 0.12, maxDrawdown: -0.05, peakDate: '2026-02-01', troughDate: '2026-03-01', recoveryDate: null },
  } as never);
  expect(await loadPerformance(hostApi, ['a1'], '2026-01-01', '2026-12-30')).toEqual({
    twr: 0.0988,
    annualizedTwr: 0.0992,
    irr: 0.095,
    annualizedIrr: 0.0955,
    returnOnCost: 0.1,
    twrUnavailableReason: null,
    volatility: 0.12,
    maxDrawdown: -0.05,
    peakDate: '2026-02-01',
    troughDate: '2026-03-01',
    recoveryDate: null,
  });

  // Nested 3.14+ returns with missing/non-finite fields safely normalize to null and preserve trimmed unavailableReason.
  api.performance.calculateSummary.mockResolvedValueOnce({
    returns: {
      twr: { period: true, annualized: '   ', unavailableReason: '  TWR unavailable for mixed scopes.  ' },
      moneyWeighted: { period: [], annualized: [0.1] },
      returnOnCost: { period: false },
    },
    risk: { volatility: true, maxDrawdown: '   ' },
  } as never);
  expect(await loadPerformance(hostApi, ['a1'], '2026-01-01', '2026-12-30')).toEqual({
    twr: null,
    annualizedTwr: null,
    irr: null,
    annualizedIrr: null,
    returnOnCost: null,
    twrUnavailableReason: 'TWR unavailable for mixed scopes.',
    volatility: null,
    maxDrawdown: null,
    peakDate: null,
    troughDate: null,
    recoveryDate: null,
  });
});

it('records profileErrors instead of throwing when getProfile resolves to undefined (base and snapshot-only)', async () => {
  const { api, hostApi } = makeHostApi();
  api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' }), makeAccount({ id: 'h1', trackingMode: 'HOLDINGS' })]);
  api.activities.getAll.mockResolvedValue([makeActivity({ accountId: 'a1', assetId: 'GHOST', date: new Date(2026, 0, 5) })]);
  api.snapshots.getAll.mockResolvedValue([{ id: 's1', snapshotDate: '2026-01-05' } as never]);
  api.snapshots.getByDate.mockResolvedValue([
    {
      id: 'SEC-h1-SNAPGHOST',
      holdingType: 'security',
      instrument: { id: 'SNAPGHOST', symbol: 'SNAPGHOST', name: 'Snapshot Ghost' },
      localCurrency: 'USD',
      quantity: 5,
    } as never,
  ]);
  api.assets.getProfile.mockResolvedValue(undefined as never);

  const base = await loadBase(hostApi);
  expect(base.profileErrors.GHOST).toContain('GHOST');
  expect(base.multipliers.GHOST).toBeUndefined();

  const loaded = await loadAttributionInput(
    hostApi,
    base,
    { accountIds: ['a1', 'h1'], start: '2026-01-01', end: '2026-01-10', includeHoldingsAccounts: true },
    async () => [],
  );
  expect(loaded.warnings.some((w) => w.includes('SNAPGHOST'))).toBe(true);
});

describe('loadAttributionInput snapshots', () => {
  const snapInfo = (snapshotDate: string): SnapshotInfo => ({
    id: `s-${snapshotDate}`,
    snapshotDate,
    source: 'MANUAL',
    positionCount: 1,
    cashCurrencyCount: 0,
  });

  const snapHolding = (overrides: Partial<Holding>): Holding =>
    ({
      id: 'h-1',
      holdingType: 'security',
      accountId: 'hold',
      quantity: 1,
      localCurrency: 'USD',
      baseCurrency: 'SGD',
      marketValue: { local: 100, base: 135 },
      ...overrides,
    }) as Holding;

  it('never calls api.snapshots when includeHoldingsAccounts is false or omitted', async () => {
    const { api, hostApi } = makeHostApi();
    const txAccount = makeAccount({ id: 'tx', name: 'Broker', trackingMode: 'TRANSACTIONS' });
    const holdAccount = makeAccount({ id: 'hold', name: 'Manual IRA', trackingMode: 'HOLDINGS' });
    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [txAccount, holdAccount],
      activities: [makeActivity({ accountId: 'tx', assetId: 'AAPL', date: new Date(2026, 0, 5), quantity: '1', currency: 'SGD' })],
      multipliers: { AAPL: '1' },
      assetMeta: {},
      profileErrors: {},
    };

    const omitted = await loadAttributionInput(hostApi, base, { start: '2026-01-01', end: '2026-01-31' }, async () => []);
    const disabled = await loadAttributionInput(
      hostApi,
      base,
      { start: '2026-01-01', end: '2026-01-31', includeHoldingsAccounts: false },
      async () => [],
    );

    expect(api.snapshots.getAll).not.toHaveBeenCalled();
    expect(api.snapshots.getByDate).not.toHaveBeenCalled();
    expect(omitted.excludedAccounts).toEqual(['Manual IRA']);
    expect(omitted.approximateAccounts).toEqual([]);
    expect(omitted.accountIds).toEqual(['tx']);
    expect(disabled.excludedAccounts).toEqual(['Manual IRA']);
    expect(disabled.approximateAccounts).toEqual([]);
    expect(disabled.accountIds).toEqual(['tx']);
  });

  it('loads snapshots, profiles, names, quotes, and FX rates for snapshot-only foreign securities and foreign cash when includeHoldingsAccounts is true', async () => {
    const { api, hostApi } = makeHostApi();
    const txAccount = makeAccount({ id: 'tx', name: 'Broker', trackingMode: 'TRANSACTIONS' });
    const holdAccount = makeAccount({ id: 'hold', name: 'Manual IRA', trackingMode: 'HOLDINGS' });
    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [txAccount, holdAccount],
      activities: [
        makeActivity({
          accountId: 'tx',
          assetId: 'AAPL',
          assetSymbol: 'AAPL',
          assetName: 'Apple Inc.',
          date: new Date(2026, 0, 5),
          quantity: '1',
          currency: 'SGD',
        }),
      ],
      multipliers: { AAPL: '1' },
      assetMeta: { AAPL: { instrumentType: 'EQUITY', kind: 'INVESTMENT' } },
      profileErrors: { AAPL: 'existing tx error' },
    };

    api.snapshots.getAll.mockResolvedValue([
      snapInfo('2025-11-01'),
      snapInfo('2025-12-31'),
      snapInfo('2025-12-31'), // duplicate date should be fetched once
      snapInfo('2026-01-15'),
      snapInfo('2026-02-01'), // after end, should be ignored
    ]);

    api.snapshots.getByDate.mockImplementation(async (_accountId, date) => {
      if (date === '2025-11-01') {
        return [
          snapHolding({
            id: 'h-fund',
            holdingType: 'security',
            quantity: 5,
            localCurrency: 'EUR',
            instrument: {
              id: 'FUND_SNAP',
              symbol: '0P0001AF7U',
              name: 'Global Bond Fund',
              currency: 'EUR',
              quoteMode: 'MARKET',
            },
          }),
        ];
      }
      if (date === '2025-12-31') {
        return [
          snapHolding({
            id: 'h-fund',
            holdingType: 'security',
            quantity: 10,
            localCurrency: 'EUR',
            instrument: {
              id: 'FUND_SNAP',
              symbol: '0P0001AF7U',
              name: 'Global Bond Fund',
              currency: 'EUR',
              quoteMode: 'MARKET',
            },
          }),
          snapHolding({
            id: 'NO_INST',
            holdingType: 'security',
            quantity: 2,
            localCurrency: 'GBP',
            instrument: null,
          }),
          snapHolding({
            id: 'h-opt',
            holdingType: 'security',
            quantity: 1,
            localCurrency: 'USD',
            instrument: {
              id: 'OPT_SNAP',
              symbol: 'OPT_SNAP',
              name: 'Call Option',
              currency: 'USD',
              quoteMode: 'MARKET',
            },
          }),
          snapHolding({
            id: 'cash-jpy',
            holdingType: 'cash',
            quantity: 50000,
            localCurrency: 'JPY',
          }),
          snapHolding({
            id: 'alt-house',
            holdingType: 'AlternativeAsset',
            quantity: 1,
            localCurrency: 'SGD',
          }),
        ];
      }
      if (date === '2026-01-15') {
        return [
          snapHolding({
            id: 'h-fund',
            holdingType: 'security',
            quantity: 12,
            localCurrency: 'EUR',
            instrument: {
              id: 'FUND_SNAP',
              symbol: '0P0001AF7U',
              name: 'Global Bond Fund',
              currency: 'EUR',
              quoteMode: 'MARKET',
            },
          }),
          snapHolding({
            id: 'h-opt',
            holdingType: 'security',
            quantity: 1,
            localCurrency: 'USD',
            instrument: {
              id: 'OPT_SNAP',
              symbol: 'OPT_SNAP',
              name: 'Call Option',
              currency: 'USD',
              quoteMode: 'MARKET',
            },
          }),
          snapHolding({
            id: 'cash-jpy',
            holdingType: 'cash',
            quantity: 40000,
            localCurrency: 'JPY',
          }),
        ];
      }
      return [];
    });

    api.assets.getProfile.mockImplementation(async (id) => {
      if (id === 'FUND_SNAP') return makeAsset({ id, instrumentType: 'MUTUAL_FUND', kind: 'INVESTMENT' });
      if (id === 'OPT_SNAP') {
        return makeAsset({ id, instrumentType: 'OPTION', kind: 'INVESTMENT', metadata: { option: { multiplier: 100 } } });
      }
      if (id === 'NO_INST') throw new Error('missing profile');
      return makeAsset({ id });
    });

    const fxRequested: string[] = [];
    const getFxRates = vi.fn(async (from: string, _to: string, dates: string[]) => {
      fxRequested.push(from);
      return dates.map((date) => ({ date, rate: 1.5, error: null }));
    });
    const getHistory = vi.fn(async (id: string): Promise<Quote[]> => [
      makeQuote({ assetId: id, timestamp: '2026-01-15T00:00:00Z', close: 20, currency: 'EUR' }),
    ]);

    const loaded = await loadAttributionInput(
      hostApi,
      base,
      { start: '2026-01-01', end: '2026-01-31', includeHoldingsAccounts: true },
      getHistory,
      getFxRates,
    );

    expect(api.snapshots.getAll).toHaveBeenCalledTimes(1);
    expect(api.snapshots.getAll).toHaveBeenCalledWith('hold', undefined, '2026-01-31');
    expect(api.snapshots.getByDate).toHaveBeenCalledTimes(2);
    expect(api.snapshots.getByDate).toHaveBeenCalledWith('hold', '2025-12-31');
    expect(api.snapshots.getByDate).toHaveBeenCalledWith('hold', '2026-01-15');

    expect(loaded.accountIds).toEqual(['tx', 'hold']);
    expect(loaded.approximateAccounts).toEqual(['Manual IRA']);
    expect(loaded.excludedAccounts).toEqual([]);

    // Morningstar ID uses name; normal symbol keeps fullName separately; missing instrument falls back to h.id.
    expect(loaded.names).toEqual({
      AAPL: 'AAPL',
      FUND_SNAP: 'Global Bond Fund',
      NO_INST: 'NO_INST',
      OPT_SNAP: 'OPT_SNAP',
    });
    expect(loaded.fullNames).toEqual({
      AAPL: 'Apple Inc.',
      OPT_SNAP: 'Call Option',
    });

    // Profiles fetched for snapshot-only assets without mutating base.
    expect(api.assets.getProfile).toHaveBeenCalledWith('FUND_SNAP');
    expect(api.assets.getProfile).toHaveBeenCalledWith('OPT_SNAP');
    expect(api.assets.getProfile).toHaveBeenCalledWith('NO_INST');
    expect(api.assets.getProfile).not.toHaveBeenCalledWith('AAPL');
    expect(loaded.input.multipliers).toEqual({ AAPL: '1', FUND_SNAP: '1', OPT_SNAP: '100' });
    expect(loaded.assetMeta).toEqual({
      AAPL: { instrumentType: 'EQUITY', kind: 'INVESTMENT' },
      FUND_SNAP: { instrumentType: 'MUTUAL_FUND', kind: 'INVESTMENT' },
      OPT_SNAP: { instrumentType: 'OPTION', kind: 'INVESTMENT' },
    });
    expect(base.multipliers).toEqual({ AAPL: '1' });
    expect(base.assetMeta).toEqual({ AAPL: { instrumentType: 'EQUITY', kind: 'INVESTMENT' } });
    expect(base.profileErrors).toEqual({ AAPL: 'existing tx error' });

    // Snapshot-only securities get quote histories and all snapshot currencies (including cash) get FX rates.
    expect(getHistory.mock.calls.map(([id]) => id).sort()).toEqual(['AAPL', 'FUND_SNAP', 'NO_INST', 'OPT_SNAP']);
    expect(fxRequested.sort()).toEqual(['EUR', 'GBP', 'JPY', 'USD']);
    expect(api.performance.calculateSummary).toHaveBeenCalledWith({
      itemType: 'account',
      itemId: 'portfolio-insights:scope',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      filter: { type: 'accounts', accountIds: ['tx', 'hold'] },
    });
    expect(loaded.warnings).toContain(
      'Account "Manual IRA" uses periodic snapshots; quantity changes between snapshots are treated as flows at close price (income and intra-period trades are approximate).',
    );
    expect(loaded.warnings).toContain('Asset profile for NO_INST unavailable (Error: missing profile); valued at 1 unit per contract');
    expect(loaded.warnings).toContain('existing tx error');

    // When start is null, all snapshots <= end are fetched and start is derived from the earliest snapshot date.
    api.snapshots.getByDate.mockClear();
    const inception = await loadAttributionInput(
      hostApi,
      { ...base, activities: [] },
      { accountId: 'hold', start: null, end: '2026-01-31', includeHoldingsAccounts: true },
      getHistory,
      getFxRates,
    );
    expect(api.snapshots.getByDate).toHaveBeenCalledWith('hold', '2025-11-01');
    expect(api.snapshots.getByDate).toHaveBeenCalledWith('hold', '2025-12-31');
    expect(api.snapshots.getByDate).toHaveBeenCalledWith('hold', '2026-01-15');
    expect(api.snapshots.getByDate).not.toHaveBeenCalledWith('hold', '2026-02-01');
    expect(inception.input.start).toBe('2025-10-31');
  });

  it('excludes HOLDINGS account with zero snapshots even when includeHoldingsAccounts is true and records warning', async () => {
    const { api, hostApi } = makeHostApi();
    const emptyHold = makeAccount({ id: 'hold-empty', name: 'Empty IRA', trackingMode: 'HOLDINGS' });
    const futureHold = makeAccount({ id: 'hold-future', name: 'Future IRA', trackingMode: 'HOLDINGS' });
    const base = {
      settings: makeSettings({ baseCurrency: 'SGD' }),
      accounts: [emptyHold, futureHold],
      activities: [],
      multipliers: {},
      assetMeta: {},
      profileErrors: {},
    };

    api.snapshots.getAll.mockImplementation(async (accountId) => (accountId === 'hold-future' ? [snapInfo('2026-02-15')] : []));

    const loaded = await loadAttributionInput(
      hostApi,
      base,
      { start: '2026-01-01', end: '2026-01-31', includeHoldingsAccounts: true },
      async () => [],
    );

    expect(api.snapshots.getByDate).not.toHaveBeenCalled();
    expect(loaded.excludedAccounts).toEqual(['Empty IRA', 'Future IRA']);
    expect(loaded.approximateAccounts).toEqual([]);
    expect(loaded.accountIds).toEqual([]);
    expect(loaded.twr).toBeNull();
    expect(loaded.warnings).toEqual([
      'Account "Empty IRA" has no snapshots on or before 2026-01-31 and is excluded.',
      'Account "Future IRA" has no snapshots on or before 2026-01-31 and is excluded.',
    ]);
  });
});
