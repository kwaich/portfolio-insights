import { QueryClient } from '@tanstack/react-query';
import type {
  Account,
  ActivityDetails,
  AddonContext,
  Asset,
  ExchangeRateDateQuery,
  HostAPI,
  Quote,
  Settings,
} from '@wealthfolio/addon-sdk';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isoDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function buildDailySeries(start: string, end: string, startPrice: number, endPrice: number, vol: number, seed: number) {
  const rand = mulberry32(seed);
  const dates: string[] = [];
  const cur = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (cur <= last) {
    dates.push(isoDate(cur));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  const n = Math.max(1, dates.length - 1);
  const out: Array<{ date: string; value: number }> = [];
  let drift = 0;
  for (let i = 0; i < dates.length; i++) {
    const t = i / n;
    const base = startPrice + (endPrice - startPrice) * t;
    if (i > 0 && i < n) {
      drift += (rand() - 0.5) * vol;
      drift *= 0.94;
    } else {
      drift = 0;
    }
    const v = Math.max(startPrice * 0.4, base * (1 + drift));
    out.push({ date: dates[i], value: Number(v.toFixed(4)) });
  }
  return out;
}

const START = '2025-12-01';
const END = '2026-12-27';

const settings: Settings = {
  theme: 'light',
  font: 'system',
  baseCurrency: 'USD',
  timezone: 'UTC',
  defaultReturnMetric: 'twr',
  onboardingCompleted: true,
  autoUpdateCheckEnabled: false,
  menuBarVisible: true,
  syncEnabled: false,
};

const accounts: Account[] = [
  {
    id: 'acct-taxable',
    name: 'Global Brokerage',
    accountType: 'SECURITIES',
    balance: 0,
    currency: 'USD',
    isDefault: true,
    isActive: true,
    isArchived: false,
    trackingMode: 'TRANSACTIONS',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
  },
  {
    id: 'acct-intl',
    name: 'International Equity',
    accountType: 'SECURITIES',
    balance: 0,
    currency: 'EUR',
    isDefault: false,
    isActive: true,
    isArchived: false,
    trackingMode: 'TRANSACTIONS',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
  },
];

interface AssetSpec {
  id: string;
  symbol: string;
  name: string;
  currency: string;
  accountId: string;
  accountName: string;
  accountCurrency: string;
  startPrice: number;
  endPrice: number;
  qty: number;
  vol: number;
  seed: number;
  dividends?: Array<{ date: string; amount: number }>;
  fxOnBuy?: number;
}

const specs: AssetSpec[] = [
  {
    id: 'VOO',
    symbol: 'VOO',
    name: 'Vanguard S&P 500 ETF',
    currency: 'USD',
    accountId: 'acct-taxable',
    accountName: 'Global Brokerage',
    accountCurrency: 'USD',
    startPrice: 515,
    endPrice: 582,
    qty: 90,
    vol: 0.015,
    seed: 101,
    dividends: [
      { date: '2026-03-26', amount: 156.4 },
      { date: '2026-06-25', amount: 162.8 },
      { date: '2026-09-24', amount: 159.1 },
      { date: '2026-12-18', amount: 168.5 },
    ],
  },
  {
    id: 'ASML.AS',
    symbol: 'ASML.AS',
    name: 'ASML Holding N.V.',
    currency: 'EUR',
    accountId: 'acct-intl',
    accountName: 'International Equity',
    accountCurrency: 'EUR',
    startPrice: 678,
    endPrice: 774,
    qty: 34,
    vol: 0.025,
    seed: 202,
    dividends: [
      { date: '2026-05-06', amount: 112.2 },
      { date: '2026-11-12', amount: 54.4 },
    ],
  },
  {
    id: 'VWRA.L',
    symbol: 'VWRA.L',
    name: 'Vanguard FTSE All-World ETF',
    currency: 'USD',
    accountId: 'acct-taxable',
    accountName: 'Global Brokerage',
    accountCurrency: 'USD',
    startPrice: 138,
    endPrice: 153.5,
    qty: 210,
    vol: 0.014,
    seed: 303,
  },
  {
    id: 'SCHD',
    symbol: 'SCHD',
    name: 'Schwab US Dividend Equity ETF',
    currency: 'USD',
    accountId: 'acct-taxable',
    accountName: 'Global Brokerage',
    accountCurrency: 'USD',
    startPrice: 27.6,
    endPrice: 28.9,
    qty: 700,
    vol: 0.012,
    seed: 404,
    dividends: [
      { date: '2026-03-30', amount: 184.0 },
      { date: '2026-06-29', amount: 191.5 },
      { date: '2026-09-28', amount: 196.2 },
      { date: '2026-12-16', amount: 202.8 },
    ],
  },
  {
    id: '7203.T',
    symbol: '7203.T',
    name: 'Toyota Motor Corp.',
    currency: 'JPY',
    accountId: 'acct-taxable',
    accountName: 'Global Brokerage',
    accountCurrency: 'USD',
    startPrice: 2760,
    endPrice: 3180,
    qty: 900,
    vol: 0.022,
    seed: 505,
    fxOnBuy: 0.00675,
    dividends: [
      { date: '2026-05-26', amount: 40500 },
      { date: '2026-11-25', amount: 45000 },
    ],
  },
  {
    id: 'NESN.SW',
    symbol: 'NESN.SW',
    name: 'Nestlé S.A.',
    currency: 'CHF',
    accountId: 'acct-intl',
    accountName: 'International Equity',
    accountCurrency: 'EUR',
    startPrice: 82.4,
    endPrice: 76.2,
    qty: 140,
    vol: 0.017,
    seed: 707,
    dividends: [{ date: '2026-04-22', amount: 427.0 }],
  },
];

// Build FX series to USD (quote = USD per 1 unit of foreign currency)
const fxSeries: Record<string, Map<string, number>> = {
  EUR: new Map(buildDailySeries(START, END, 1.048, 1.118, 0.012, 901).map((p) => [p.date, p.value])),
  JPY: new Map(buildDailySeries(START, END, 0.00675, 0.00612, 0.015, 903).map((p) => [p.date, p.value])),
  CHF: new Map(buildDailySeries(START, END, 1.105, 1.168, 0.011, 904).map((p) => [p.date, p.value])),
};

const quoteHistories: Record<string, Quote[]> = {};
const activities: ActivityDetails[] = [];
const assets: Record<string, Asset> = {};

let actSeq = 1;
const makeAct = (
  partial: Partial<ActivityDetails> &
    Pick<
      ActivityDetails,
      'activityType' | 'date' | 'accountId' | 'accountName' | 'accountCurrency' | 'assetId' | 'assetSymbol' | 'assetName' | 'currency'
    >,
): ActivityDetails => {
  const id = `act-${actSeq++}`;
  return {
    id,
    status: 'POSTED',
    quantity: null,
    unitPrice: null,
    amount: null,
    fee: 0,
    tax: 0,
    needsReview: false,
    createdAt: partial.date,
    updatedAt: partial.date,
    ...partial,
  };
};

// Initial cash deposits so cash stays positive throughout
activities.push(
  makeAct({
    activityType: 'DEPOSIT',
    date: new Date('2025-12-01T09:00:00Z'),
    accountId: 'acct-taxable',
    accountName: 'Global Brokerage',
    accountCurrency: 'USD',
    assetId: '$CASH-USD',
    assetSymbol: 'USD',
    assetName: 'US Dollar',
    currency: 'USD',
    amount: 120000,
    metadata: { flow: { is_external: true } },
  }),
  makeAct({
    activityType: 'DEPOSIT',
    date: new Date('2025-12-01T09:00:00Z'),
    accountId: 'acct-intl',
    accountName: 'International Equity',
    accountCurrency: 'EUR',
    assetId: '$CASH-EUR',
    assetSymbol: 'EUR',
    assetName: 'Euro',
    currency: 'EUR',
    amount: 55000,
    metadata: { flow: { is_external: true } },
  }),
  makeAct({
    activityType: 'DEPOSIT',
    date: new Date('2025-12-01T09:00:00Z'),
    accountId: 'acct-taxable',
    accountName: 'Global Brokerage',
    accountCurrency: 'JPY',
    assetId: '$CASH-JPY',
    assetSymbol: 'JPY',
    assetName: 'Japanese Yen',
    currency: 'JPY',
    amount: 3400000,
    metadata: { flow: { is_external: true } },
  }),
  makeAct({
    activityType: 'DEPOSIT',
    date: new Date('2025-12-01T09:00:00Z'),
    accountId: 'acct-intl',
    accountName: 'International Equity',
    accountCurrency: 'CHF',
    assetId: '$CASH-CHF',
    assetSymbol: 'CHF',
    assetName: 'Swiss Franc',
    currency: 'CHF',
    amount: 12000,
    metadata: { flow: { is_external: true } },
  }),
  // Mid-year deposit into USD brokerage so TWR vs Simple return differ slightly
  makeAct({
    activityType: 'DEPOSIT',
    date: new Date('2026-06-15T10:00:00Z'),
    accountId: 'acct-taxable',
    accountName: 'Global Brokerage',
    accountCurrency: 'USD',
    assetId: '$CASH-USD',
    assetSymbol: 'USD',
    assetName: 'US Dollar',
    currency: 'USD',
    amount: 15000,
    metadata: { flow: { is_external: true } },
  }),
);

for (const spec of specs) {
  const series = buildDailySeries(START, END, spec.startPrice, spec.endPrice, spec.vol, spec.seed);
  assets[spec.id] = {
    id: spec.id,
    kind: 'INVESTMENT',
    name: spec.name,
    quoteMode: 'MARKET',
    quoteCcy: spec.currency,
    instrumentType: 'EQUITY',
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
  };
  quoteHistories[spec.id] = series.map((pt, i) => ({
    id: `q-${spec.id}-${i}`,
    createdAt: `${pt.date}T16:00:00Z`,
    dataSource: 'YAHOO',
    timestamp: `${pt.date}T16:00:00Z`,
    assetId: spec.id,
    open: pt.value,
    high: pt.value * 1.005,
    low: pt.value * 0.995,
    volume: 500000,
    close: pt.value,
    adjclose: pt.value,
    currency: spec.currency,
  }));

  const buyPrice = series[0].value;
  activities.push(
    makeAct({
      activityType: 'BUY',
      date: new Date('2025-12-01T14:00:00Z'),
      accountId: spec.accountId,
      accountName: spec.accountName,
      accountCurrency: spec.currency,
      assetId: spec.id,
      assetSymbol: spec.symbol,
      assetName: spec.name,
      currency: spec.currency,
      quantity: spec.qty,
      unitPrice: buyPrice,
      amount: Number((buyPrice * spec.qty).toFixed(2)),
    }),
  );

  for (const div of spec.dividends ?? []) {
    activities.push(
      makeAct({
        activityType: 'DIVIDEND',
        date: new Date(`${div.date}T12:00:00Z`),
        accountId: spec.accountId,
        accountName: spec.accountName,
        accountCurrency: spec.currency,
        assetId: spec.id,
        assetSymbol: spec.symbol,
        assetName: spec.name,
        currency: spec.currency,
        amount: div.amount,
      }),
    );
  }
}

// Add a mid-year top-up to VOO so the mid-year deposit is deployed
const midVooQuote = quoteHistories['VOO'].find((q) => q.timestamp.startsWith('2026-06-16'))!;
activities.push(
  makeAct({
    activityType: 'BUY',
    date: new Date('2026-06-16T14:00:00Z'),
    accountId: 'acct-taxable',
    accountName: 'Global Brokerage',
    accountCurrency: 'USD',
    assetId: 'VOO',
    assetSymbol: 'VOO',
    assetName: 'Vanguard S&P 500 ETF',
    currency: 'USD',
    quantity: 20,
    unitPrice: midVooQuote.close,
    amount: Number((midVooQuote.close * 20).toFixed(2)),
  }),
);

export function createMockAddonContext(): { ctx: AddonContext; queryClient: QueryClient } {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  const scenario = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('scenario') : null;

  const api = {
    settings: { get: async () => settings },
    accounts: { getAll: async () => accounts },
    activities: { getAll: async () => activities },
    assets: { getProfile: async (id: string) => assets[id] },
    quotes: { getHistory: async (id: string) => quoteHistories[id] ?? [] },
    exchangeRates: {
      getRatesForDates: async (queries: ExchangeRateDateQuery[]) =>
        queries.map((q) => ({
          ...q,
          rate: q.fromCurrency === q.toCurrency ? 1 : (fxSeries[q.fromCurrency]?.get(q.date) ?? null),
        })),
    },
    performance: {
      calculateSummary: async () =>
        scenario === 'nan-twr'
          ? {
              returns: {
                twr: { period: Number.NaN, annualized: Number.POSITIVE_INFINITY },
                moneyWeighted: { period: Number.NaN, annualized: null },
                returnOnCost: {},
              },
              risk: { volatility: Number.NaN, maxDrawdown: null, peakDate: null, troughDate: null, recoveryDate: null },
            }
          : {
              returns: {
                twr: { period: 0.0872, annualized: 0.0878 },
                moneyWeighted: { period: 0.0854, annualized: 0.086 },
                returnOnCost: {},
              },
              risk: { volatility: 0.114, maxDrawdown: -0.062, peakDate: '2026-02-19', troughDate: '2026-04-08', recoveryDate: null },
            },
    },
    market: { sync: async () => {} },
    events: {
      portfolio: {
        onUpdateComplete: async () => () => {},
        onUpdateError: async () => () => {},
      },
    },
    files: {
      openSaveDialog: async (content: Uint8Array | Blob | string, name: string) => {
        if (typeof window !== 'undefined') {
          const text =
            typeof content === 'string'
              ? content
              : content instanceof Uint8Array
                ? new TextDecoder().decode(content)
                : await content.text();
          const w = window as Window & { __savedCsv?: Array<{ name: string; content: string }> };
          w.__savedCsv = [...(w.__savedCsv ?? []), { name, content: text }];
        }
        return true;
      },
    },
    snapshots: {
      getAll: async () => [],
      getByDate: async () => [],
    },
    storage: {
      get: async () => null,
      set: async () => {},
    },
    toast: {
      success: () => {},
      warning: () => {},
      error: () => {},
    },
    logger: {
      warn: console.warn.bind(console),
      error: console.error.bind(console),
    },
    query: { getClient: () => queryClient },
  };

  return {
    queryClient,
    ctx: { api: api as unknown as HostAPI } as unknown as AddonContext,
  };
}
