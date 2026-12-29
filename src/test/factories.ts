import { QueryClient } from '@tanstack/react-query';
import type { Account, ActivityDetails, AddonContext, Asset, HostAPI, Quote, RouteConfig, Settings } from '@wealthfolio/addon-sdk';
import { vi } from 'vitest';

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${++seq}`;

export function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    theme: 'light',
    font: 'system',
    baseCurrency: 'SGD',
    defaultReturnMetric: 'twr',
    onboardingCompleted: true,
    autoUpdateCheckEnabled: false,
    menuBarVisible: true,
    syncEnabled: false,
    ...overrides,
  };
}

export function makeAccount(overrides: Partial<Account> = {}): Account {
  const id = overrides.id ?? nextId('acct');
  return {
    id,
    name: `Account ${id}`,
    accountType: 'SECURITIES',
    balance: 0,
    currency: 'SGD',
    isDefault: false,
    isActive: true,
    isArchived: false,
    trackingMode: 'TRANSACTIONS',
    createdAt: new Date(2025, 0, 1),
    updatedAt: new Date(2025, 0, 1),
    ...overrides,
  };
}

export function makeActivity(overrides: Partial<ActivityDetails> = {}): ActivityDetails {
  const id = overrides.id ?? nextId('act');
  return {
    id,
    activityType: 'BUY',
    status: 'POSTED',
    date: new Date(2026, 0, 5),
    quantity: null,
    unitPrice: null,
    amount: null,
    fee: null,
    tax: null,
    currency: 'SGD',
    needsReview: false,
    createdAt: new Date(2026, 0, 5),
    assetId: 'AAPL',
    updatedAt: new Date(2026, 0, 5),
    accountId: 'acct-1',
    accountName: 'Main',
    accountCurrency: 'SGD',
    assetSymbol: 'AAPL',
    assetName: 'Apple Inc.',
    ...overrides,
  };
}

export function makeAsset(overrides: Partial<Asset> = {}): Asset {
  const id = overrides.id ?? nextId('asset');
  return {
    id,
    kind: 'INVESTMENT',
    name: id,
    quoteMode: 'MARKET',
    quoteCcy: 'USD',
    instrumentType: 'EQUITY',
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    ...overrides,
  };
}

export function makeQuote(overrides: Partial<Quote> = {}): Quote {
  const id = overrides.id ?? nextId('q');
  const close = overrides.close ?? 100;
  return {
    id,
    createdAt: '2026-01-05T00:00:00Z',
    dataSource: 'YAHOO',
    timestamp: '2026-01-05T00:00:00Z',
    assetId: 'AAPL',
    open: close,
    high: close,
    low: close,
    volume: 1000,
    close,
    adjclose: close,
    currency: 'USD',
    ...overrides,
  };
}

export function makeHostApi() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  const api = {
    settings: {
      get: vi.fn<HostAPI['settings']['get']>().mockResolvedValue(makeSettings()),
    },
    accounts: {
      getAll: vi.fn<HostAPI['accounts']['getAll']>().mockResolvedValue([]),
    },
    activities: {
      getAll: vi.fn<HostAPI['activities']['getAll']>().mockResolvedValue([]),
    },
    snapshots: {
      getAll: vi.fn<HostAPI['snapshots']['getAll']>().mockResolvedValue([]),
      getByDate: vi.fn<HostAPI['snapshots']['getByDate']>().mockResolvedValue([]),
    },
    assets: {
      getProfile: vi.fn<HostAPI['assets']['getProfile']>().mockImplementation(async (id) => makeAsset({ id })),
    },
    quotes: {
      getHistory: vi.fn<HostAPI['quotes']['getHistory']>().mockResolvedValue([]),
    },
    exchangeRates: {
      getRatesForDates: vi.fn<HostAPI['exchangeRates']['getRatesForDates']>().mockResolvedValue([]),
    },
    performance: {
      calculateSummary: vi.fn<HostAPI['performance']['calculateSummary']>().mockResolvedValue({
        returns: { twr: 0.05 },
      } as Awaited<ReturnType<HostAPI['performance']['calculateSummary']>>),
    },
    market: {
      sync: vi.fn<HostAPI['market']['sync']>().mockResolvedValue(undefined),
    },
    events: {
      portfolio: {
        onUpdateComplete: vi.fn<HostAPI['events']['portfolio']['onUpdateComplete']>().mockResolvedValue(() => {}),
        onUpdateError: vi.fn<HostAPI['events']['portfolio']['onUpdateError']>().mockResolvedValue(() => {}),
      },
    },
    files: {
      openSaveDialog: vi.fn<HostAPI['files']['openSaveDialog']>().mockResolvedValue(true),
    },
    storage: {
      get: vi.fn<HostAPI['storage']['get']>().mockResolvedValue(null),
      set: vi.fn<HostAPI['storage']['set']>().mockResolvedValue(undefined),
    },
    toast: {
      success: vi.fn<HostAPI['toast']['success']>(),
      warning: vi.fn<HostAPI['toast']['warning']>(),
      error: vi.fn<HostAPI['toast']['error']>(),
    },
    logger: {
      error: vi.fn<HostAPI['logger']['error']>(),
      warn: vi.fn<HostAPI['logger']['warn']>(),
    },
    query: {
      getClient: vi.fn<HostAPI['query']['getClient']>().mockReturnValue(queryClient),
    },
  };

  return { api, hostApi: api as unknown as HostAPI, queryClient };
}

export function makeAddonContext() {
  const { api, hostApi, queryClient } = makeHostApi();
  const routes: RouteConfig[] = [];
  const disableCallbacks: Array<() => void> = [];

  const ctx = {
    api: hostApi,
    router: {
      add: vi.fn((route: RouteConfig) => {
        routes.push(route);
      }),
    },
    onDisable: vi.fn((cb: () => void) => {
      disableCallbacks.push(cb);
    }),
  } as unknown as AddonContext;

  return { ctx, api, hostApi, queryClient, routes, disableCallbacks };
}
