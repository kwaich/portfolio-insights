// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Holding, SnapshotInfo } from '@wealthfolio/addon-sdk';
import Decimal from 'decimal.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as attributeModule from '../lib/attribution/attribute';
import type { AttributionResult, Components, LineResult } from '../lib/attribution/types';
import { makeAccount, makeActivity, makeAddonContext, makeAsset, makeQuote, makeSettings } from '../test/factories';
import { mockToggleBalanceVisibility, setMockBalanceHidden } from '../test/mocks/wealthfolio-ui';
import { AttributionPage, fxMoveLabel, niceAxis } from './attribution-page';

vi.mock('../lib/attribution/attribute', { spy: true });

function renderPage(setup?: (deps: ReturnType<typeof makeAddonContext>) => void) {
  const deps = makeAddonContext();
  setup?.(deps);
  const result = render(
    <QueryClientProvider client={deps.queryClient}>
      <AttributionPage ctx={deps.ctx} />
    </QueryClientProvider>,
  );
  return { ...deps, ...result };
}

const D = (n: number | string) => new Decimal(n);
const ZERO = D(0);

function fakeLine(over: Partial<LineResult> & { id: string }): LineResult {
  return {
    key: `${over.kind ?? 'asset'}:${over.id}`,
    kind: 'asset',
    currency: 'SGD',
    gaps: [],
    startValue: D(100),
    endValue: D(100),
    netFlows: ZERO,
    income: ZERO,
    grossIncome: ZERO,
    feesAndTaxes: ZERO,
    priceEffect: ZERO,
    fxEffect: ZERO,
    gain: ZERO,
    contributionPp: ZERO,
    pricePp: ZERO,
    fxPp: ZERO,
    incomePp: ZERO,
    residual: ZERO,
    reconciled: true,
    averageCapital: D(100),
    averageWeightPct: D(10),
    standaloneReturnPct: ZERO,
    startPrice: D(100),
    endPrice: D(100),
    closed: false,
    daily: [],
    ...over,
  };
}

function fakeResult(lines: LineResult[], total: Partial<Components> = {}): AttributionResult {
  return {
    baseCurrency: 'SGD',
    start: '2025-12-31',
    end: '2026-03-20',
    lines,
    total: {
      startValue: D(1000),
      endValue: D(1000),
      netFlows: ZERO,
      externalFlows: ZERO,
      income: ZERO,
      grossIncome: ZERO,
      feesAndTaxes: ZERO,
      priceEffect: ZERO,
      fxEffect: ZERO,
      gain: ZERO,
      contributionPp: ZERO,
      pricePp: ZERO,
      fxPp: ZERO,
      incomePp: ZERO,
      residual: ZERO,
      reconciled: true,
      ...total,
    },
    averageCapital: D(1000),
    daily: [],
    fxGaps: {},
    warnings: [],
  };
}

const rowOf = (name: string) => within(screen.getByRole('table').querySelector('tbody')!).getByText(name).closest('tr')!;
const cellsOf = (row: HTMLElement) => Array.from(row.querySelectorAll('td'));
// td indexes: 0 Holding, 1 Start, 2 End, 3 Net flows, 4 Income, 5 Price effect, 6 FX effect, 7 Total gain, 8 Contribution, 9 Avg weight, 10 Return
// Summary amounts are base-currency formatted (whitespace normalised the way Testing Library normalises text).
const sgd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'SGD', signDisplay: 'exceptZero' });
const sgdText = (n: number) => sgd.format(n).replace(/\s+/g, ' ');
const INCOME = 4;
const PRICE = 5;
const FX = 6;

function seedStandardPortfolio(deps: ReturnType<typeof makeAddonContext>) {
  const mainAcct = makeAccount({ id: 'a1', name: 'Main Brokerage', trackingMode: 'TRANSACTIONS' });
  const holdAcct = makeAccount({ id: 'a2', name: 'Old Snapshot', trackingMode: 'HOLDINGS' });

  deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
  deps.api.accounts.getAll.mockResolvedValue([mainAcct, holdAcct]);
  deps.api.activities.getAll.mockResolvedValue([
    makeActivity({
      accountId: 'a1',
      date: new Date(2025, 11, 31),
      activityType: 'DEPOSIT',
      assetId: '$CASH-SGD',
      amount: '10000',
      currency: 'SGD',
    }),
    makeActivity({
      accountId: 'a1',
      date: new Date(2025, 11, 31),
      activityType: 'BUY',
      assetId: 'LOCAL',
      assetSymbol: 'D05',
      assetName: 'DBS Group',
      quantity: '100',
      unitPrice: '40',
      currency: 'SGD',
    }),
    makeActivity({
      accountId: 'a1',
      date: new Date(2025, 11, 31),
      activityType: 'BUY',
      assetId: 'LONG',
      assetSymbol: '0P0001AF7U',
      assetName: 'Global Equity Index Fund Class A',
      quantity: '60',
      unitPrice: '100',
      currency: 'USD',
      accountCurrency: 'SGD',
      fxRate: '1',
    }),
  ]);
  deps.api.assets.getProfile.mockImplementation(async (id) => makeAsset({ id, instrumentType: 'EQUITY' }));
  deps.api.quotes.getHistory.mockImplementation(async (id) => {
    if (id === 'LOCAL') {
      return [
        makeQuote({ assetId: 'LOCAL', timestamp: '2025-12-31T00:00:00Z', close: 40, currency: 'SGD' }),
        makeQuote({ assetId: 'LOCAL', timestamp: '2026-03-20T00:00:00Z', close: 45, currency: 'SGD' }),
      ];
    }
    return [
      makeQuote({ assetId: 'LONG', timestamp: '2025-12-31T00:00:00Z', close: 100, currency: 'USD' }),
      makeQuote({ assetId: 'LONG', timestamp: '2026-03-20T00:00:00Z', close: 110, currency: 'USD' }),
    ];
  });
  deps.api.exchangeRates.getRatesForDates.mockImplementation(async (pairs) =>
    pairs.map((p) => ({ ...p, rate: p.date >= '2026-03-01' ? 1.3 : 1.35, error: null })),
  );
  deps.api.performance.calculateSummary.mockResolvedValue({ returns: { twr: 0.0825 } } as never);
}

describe('AttributionPage', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 20)); // 2026-03-20 local
  });

  afterEach(() => {
    setMockBalanceHidden(false);
    mockToggleBalanceVisibility.mockClear();
    vi.useRealTimers();
  });

  it('shows skeleton while loading, then renders summary, chart with truncated labels, table, and data notes', async () => {
    let resolveSettings!: (v: ReturnType<typeof makeSettings>) => void;
    const deps = makeAddonContext();
    seedStandardPortfolio(deps);
    deps.api.settings.get.mockReturnValue(
      new Promise((resolve) => {
        resolveSettings = resolve;
      }),
    );

    render(
      <QueryClientProvider client={deps.queryClient}>
        <AttributionPage ctx={deps.ctx} />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId('skeleton')).toBeInTheDocument();
    resolveSettings(makeSettings({ baseCurrency: 'SGD' }));

    expect(await screen.findByText(/Currency moves contributed/)).toBeInTheDocument();
    expect(screen.getByText('Close of 2025-12-31 → 2026-03-20')).toBeInTheDocument();
    expect(screen.getByText('+8.25%')).toBeInTheDocument(); // Wealthfolio TWR

    // Data notes lists the excluded HOLDINGS account.
    const dataNotes = screen.getByText('Data notes').parentElement!;
    expect(within(dataNotes).getByText(/Old Snapshot/)).toBeInTheDocument();

    // Chart data sorted descending by contribution and long Morningstar name truncated to 19 chars + ellipsis.
    const chartEl = screen.getByTestId('composed-chart');
    const chartData = JSON.parse(chartEl.getAttribute('data-chart-data') ?? '[]') as { name: string }[];
    expect(chartData.map((d) => d.name)).toEqual(['D05', 'Global Equity Index Fund Class A']);
    const ticks = screen.getByTestId('y-axis-ticks');
    expect(ticks).toHaveTextContent('Global Equity Index…');
    expect(ticks).toHaveTextContent('D05');
    expect(screen.getByTestId('x-axis-sample')).toHaveTextContent('1.5% 0.0%');
    const tooltipContent = screen.getByTestId('chart-tooltip-content');
    expect(tooltipContent).toHaveTextContent('Price');
    expect(tooltipContent).toHaveTextContent('1.23%');
    expect(tooltipContent).toHaveTextContent('Net total');
    expect(tooltipContent).not.toHaveTextContent('customKey');

    // Table header carries base currency and footer shows Total.
    expect(screen.getByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('USD')).toBeInTheDocument(); // foreign currency badge
    expect(screen.getByText('Total')).toBeInTheDocument();
  });

  it('recovers from corrupt or failed preference reads and logs storage write errors', async () => {
    const user = userEvent.setup();
    const corrupt = renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.storage.get.mockResolvedValue('{bad json');
      deps.api.storage.set.mockRejectedValue(new Error('disk full'));
    });

    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    expect(corrupt.api.logger.warn).toHaveBeenCalledWith(expect.stringContaining('Could not read saved preferences'));

    await user.click(screen.getByRole('radio', { name: '1M' }));
    await waitFor(() => {
      expect(corrupt.api.logger.warn).toHaveBeenCalledWith(expect.stringContaining('Could not save preferences'));
    });
    corrupt.unmount();

    const rejected = renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.storage.get.mockRejectedValue(new Error('storage offline'));
    });
    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    expect(rejected.api.logger.warn).toHaveBeenCalledWith(expect.stringContaining('storage offline'));
  });

  it('sanitizes malformed prefs (non-object JSON, unknown period, invalid dates, inverted range) and deleted accounts', async () => {
    // 1. Non-object JSON logs warning and falls back to defaults.
    const arrayPrefs = renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.storage.get.mockResolvedValue('[]');
    });
    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    expect(arrayPrefs.api.logger.warn).toHaveBeenCalledWith(expect.stringContaining('unexpected shape'));
    arrayPrefs.unmount();

    // 2. Unknown period, invalid dates, non-boolean includeHoldingsAccounts, and deleted accountId fall back safely without crashing.
    const badFields = renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.storage.get.mockResolvedValue(
        JSON.stringify({
          period: 'BOGUS',
          accountId: 'deleted-acct',
          from: 'not-a-date',
          to: '2026-99-99',
          includeHoldingsAccounts: 'yes',
        }),
      );
    });
    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    expect(badFields.api.logger.warn).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'All accounts' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Include holdings-mode accounts (approx.)' })).not.toBeChecked();
    badFields.unmount();

    // 3. Saved inverted custom range drops `to` and prompts user to finish range.
    const invertedSaved = renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'CUSTOM', accountId: 'all', from: '2026-03-01', to: '2026-01-01' }));
    });
    expect(await screen.findByText('Pick a start and end date.')).toBeInTheDocument();
    expect(screen.getByLabelText('From date')).toHaveValue('2026-03-01');
    expect(screen.getByLabelText('To date')).toHaveValue('');
    invertedSaved.unmount();

    // 4. Selecting an inverted custom range in the UI displays an ordering error and does not fetch quotes.
    const invertedUi = renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'CUSTOM', accountId: 'all', from: '2026-03-01' }));
    });
    expect(await screen.findByText('Pick a start and end date.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-02-01' } });
    expect(await screen.findByText('End date must be on or after start date.')).toBeInTheDocument();
    expect(invertedUi.api.quotes.getHistory).not.toHaveBeenCalled();
    invertedUi.unmount();
  });

  it('explains negative average capital in Summary instead of zero-capital message', async () => {
    renderPage((deps) => {
      deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
      deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
      deps.api.activities.getAll.mockResolvedValue([
        makeActivity({
          accountId: 'a1',
          date: new Date(2025, 11, 31),
          activityType: 'BUY',
          assetId: 'DROP',
          assetSymbol: 'DRP',
          quantity: '10',
          unitPrice: '100',
          currency: 'SGD',
        }),
      ]);
      deps.api.quotes.getHistory.mockResolvedValue([
        makeQuote({ assetId: 'DROP', timestamp: '2025-12-31T00:00:00Z', close: 100, currency: 'SGD' }),
        makeQuote({ assetId: 'DROP', timestamp: '2026-01-01T00:00:00Z', close: 80, currency: 'SGD' }),
        makeQuote({ assetId: 'DROP', timestamp: '2026-03-20T00:00:00Z', close: 85, currency: 'SGD' }),
      ]);
    });

    expect(
      await screen.findByText(
        'Average portfolio value was negative during this period (for example, due to missing cash deposits), so contributions cannot be computed.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('% unavailable when average capital is zero or negative')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '%' })).toBeDisabled();
    expect(screen.getByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
  });

  it('restores saved prefs, supports CUSTOM range prompt and completion, and filters by account', async () => {
    const user = userEvent.setup();
    const { api } = renderPage((deps) => {
      seedStandardPortfolio(deps);
      const secondaryAcct = makeAccount({ id: 'a3', name: 'Secondary Brokerage', trackingMode: 'TRANSACTIONS' });
      deps.api.accounts.getAll.mockResolvedValue([
        makeAccount({ id: 'a1', name: 'Main Brokerage', trackingMode: 'TRANSACTIONS' }),
        makeAccount({ id: 'a2', name: 'Old Snapshot', trackingMode: 'HOLDINGS' }),
        secondaryAcct,
      ]);
      deps.api.activities.getAll.mockImplementation(async () => [
        makeActivity({
          accountId: 'a1',
          date: new Date(2025, 11, 31),
          activityType: 'BUY',
          assetId: 'LOCAL',
          assetSymbol: 'D05',
          assetName: 'DBS Group',
          quantity: '100',
          unitPrice: '40',
          currency: 'SGD',
        }),
        makeActivity({
          accountId: 'a3',
          date: new Date(2025, 11, 31),
          activityType: 'BUY',
          assetId: 'SEC1',
          assetSymbol: 'MSFT',
          assetName: 'Microsoft',
          quantity: '5',
          unitPrice: '300',
          currency: 'SGD',
        }),
      ]);
      deps.api.quotes.getHistory.mockImplementation(async (id) =>
        id === 'SEC1'
          ? [
              makeQuote({ assetId: 'SEC1', timestamp: '2025-12-31T00:00:00Z', close: 300, currency: 'SGD' }),
              makeQuote({ assetId: 'SEC1', timestamp: '2026-03-20T00:00:00Z', close: 320, currency: 'SGD' }),
            ]
          : [
              makeQuote({ assetId: id, timestamp: '2025-12-31T00:00:00Z', close: 40, currency: 'SGD' }),
              makeQuote({ assetId: id, timestamp: '2026-03-20T00:00:00Z', close: 45, currency: 'SGD' }),
            ],
      );
      deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'CUSTOM', accountId: 'all', from: '2026-01-01' }));
    });

    expect(await screen.findByText('Pick a start and end date.')).toBeInTheDocument();
    expect(api.quotes.getHistory).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-02-15' } });
    expect(await screen.findByText('Close of 2025-12-31 → 2026-02-15')).toBeInTheDocument();

    // Clearing a date updates prefs back to undefined.
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '' } });
    expect(await screen.findByText('Pick a start and end date.')).toBeInTheDocument();

    // Switching to ALL fetches inception range and changing between active accounts filters rows.
    await user.click(screen.getByRole('radio', { name: 'Since inception' }));
    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    const tbody = () => within(screen.getByRole('table').querySelector('tbody')!);
    expect(tbody().getByText('D05')).toBeInTheDocument();
    expect(tbody().getByText('MSFT')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'All accounts' }));
    await user.click(screen.getByRole('checkbox', { name: 'Secondary Brokerage' }));
    await waitFor(() => {
      expect(tbody().queryByText('D05')).not.toBeInTheDocument();
    });
    expect(tbody().getByText('MSFT')).toBeInTheDocument();
    expect(api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"accountIds":["a3"]'));

    await user.click(screen.getByRole('checkbox', { name: 'Secondary Brokerage' }));
    await user.click(screen.getByRole('checkbox', { name: 'Old Snapshot' }));
    expect(await screen.findByText('No holdings in this period.')).toBeInTheDocument();
    expect(api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"accountIds":["a2"]'));
  });

  it('sorts holdings table by toggling direction and applying column defaults', async () => {
    const user = userEvent.setup();
    renderPage(seedStandardPortfolio);

    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    const contribHead = screen.getByRole('columnheader', { name: 'Contribution' });
    expect(contribHead).toHaveAttribute('aria-sort', 'descending');

    const getBodyNames = () =>
      within(screen.getByRole('table').querySelector('tbody')!)
        .getAllByRole('row')
        .map((row) => row.querySelector('td')!.textContent);

    expect(getBodyNames()[0]).toContain('D05');

    // Clicking active column toggles ascending.
    await user.click(screen.getByRole('button', { name: 'Contribution' }));
    expect(contribHead).toHaveAttribute('aria-sort', 'ascending');
    expect(getBodyNames()[0]).toContain('Global Equity Index Fund Class A');

    // Clicking Holding defaults to ascending.
    await user.click(screen.getByRole('button', { name: 'Holding' }));
    expect(screen.getByRole('columnheader', { name: 'Holding' })).toHaveAttribute('aria-sort', 'ascending');
    expect(getBodyNames()[0]).toContain('D05');

    // Clicking Price effect defaults to descending.
    await user.click(screen.getByRole('button', { name: 'Price effect' }));
    expect(screen.getByRole('columnheader', { name: 'Price effect' })).toHaveAttribute('aria-sort', 'descending');
  });

  it('renders empty state, load errors, FX gap notes, and reconciliation failures', async () => {
    // 1. Empty state
    const empty = renderPage((deps) => {
      deps.api.settings.get.mockResolvedValue(makeSettings());
      deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
      deps.api.activities.getAll.mockResolvedValue([]);
    });
    expect(await screen.findByText('No holdings in this period.')).toBeInTheDocument();
    expect(screen.getByText(/No capital was invested during this period/)).toBeInTheDocument();
    empty.unmount();

    // 2. Load error
    const errored = renderPage((deps) => {
      deps.api.settings.get.mockRejectedValue(new Error('network down'));
    });
    expect(await screen.findByText('Could not build the report')).toBeInTheDocument();
    expect(screen.getByText('network down')).toBeInTheDocument();
    errored.unmount();

    // 3. Reconciliation failure + FX gap notes
    const zero = new Decimal(0);
    vi.mocked(attributeModule.attribute).mockReturnValueOnce({
      baseCurrency: 'SGD',
      start: '2025-12-31',
      end: '2026-03-20',
      lines: [
        {
          key: 'asset:BAD',
          kind: 'asset',
          id: 'BAD',
          currency: 'USD',
          gaps: [],
          startValue: new Decimal(100),
          endValue: new Decimal(110),
          netFlows: zero,
          income: zero,
          grossIncome: zero,
          feesAndTaxes: zero,
          priceEffect: new Decimal(5),
          fxEffect: zero,
          gain: new Decimal(5),
          contributionPp: new Decimal(5),
          pricePp: new Decimal(5),
          fxPp: zero,
          incomePp: zero,
          residual: new Decimal(-5),
          reconciled: false,
          averageCapital: new Decimal(100),
          averageWeightPct: new Decimal(100),
          standaloneReturnPct: new Decimal(5),
          startPrice: new Decimal(100),
          endPrice: new Decimal(110),
          closed: false,
          daily: [],
        },
      ],
      total: {
        startValue: new Decimal(100),
        endValue: new Decimal(110),
        netFlows: zero,
        externalFlows: zero,
        income: zero,
        grossIncome: zero,
        feesAndTaxes: zero,
        priceEffect: new Decimal(5),
        fxEffect: zero,
        gain: new Decimal(5),
        contributionPp: new Decimal(5),
        pricePp: new Decimal(5),
        fxPp: zero,
        incomePp: zero,
        residual: new Decimal(-5),
        reconciled: false,
      },
      averageCapital: new Decimal(100),
      daily: [],
      fxGaps: { USD: [{ from: '2026-01-01', to: '2026-01-10', days: 9 }] },
      warnings: ['custom engine warning'],
    });

    renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.performance.calculateSummary.mockResolvedValue({ returns: { twr: undefined } } as never);
    });

    expect(await screen.findByText('Reconciliation failed')).toBeInTheDocument();
    expect(screen.getByText(/price \+ FX \+ income is off by/)).toBeInTheDocument();
    expect(screen.getByText(/Portfolio total is off from/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Does not reconcile/)).toBeInTheDocument();
    expect(screen.getByText(/USD FX: no rate from 2026-01-01 to 2026-01-10 \(9 days\)/)).toBeInTheDocument();
    expect(screen.getByText('custom engine warning')).toBeInTheDocument();
  });

  it('handles missing price alerts and re-sync success, lingering gap warning, and failure', async () => {
    const user = userEvent.setup();
    let emitComplete!: () => void;
    let emitError!: (msg: string) => void;
    let hasGap = true;

    const { api } = renderPage((deps) => {
      deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
      deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
      deps.api.activities.getAll.mockResolvedValue([
        makeActivity({
          accountId: 'a1',
          date: new Date(2025, 11, 31),
          activityType: 'BUY',
          assetId: 'GAP',
          assetSymbol: 'GAPX',
          quantity: '10',
          unitPrice: '10',
          currency: 'SGD',
        }),
      ]);
      deps.api.quotes.getHistory.mockImplementation(async () =>
        hasGap
          ? [makeQuote({ assetId: 'GAP', timestamp: '2025-12-31T00:00:00Z', close: 10, currency: 'SGD' })]
          : [
              makeQuote({ assetId: 'GAP', timestamp: '2025-12-31T00:00:00Z', close: 10, currency: 'SGD' }),
              ...Array.from({ length: 20 }, (_, i) => {
                const d = new Date(2026, 0, 1 + i * 4);
                const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                return makeQuote({ assetId: 'GAP', timestamp: `${iso}T00:00:00Z`, close: 10 + i * 0.1, currency: 'SGD' });
              }),
              makeQuote({ assetId: 'GAP', timestamp: '2026-03-20T00:00:00Z', close: 12, currency: 'SGD' }),
            ],
      );
      deps.api.events.portfolio.onUpdateComplete.mockImplementation(async (cb) => {
        emitComplete = () => cb({ event: 'complete', payload: undefined } as never);
        return () => {};
      });
      deps.api.events.portfolio.onUpdateError.mockImplementation(async (cb) => {
        emitError = (msg) => cb({ event: 'error', payload: msg } as never);
        return () => {};
      });
      deps.api.market.sync.mockResolvedValue(undefined);
    });

    const missingSummary = await screen.findByText('Missing prices (1 holding)');
    expect(missingSummary.tagName).toBe('SPAN');
    expect(missingSummary.closest('summary')?.querySelector('h5')).toBeNull();

    // 1. Re-sync succeeds but gap persists -> toast.warning
    await user.click(screen.getByRole('button', { name: 'Re-sync prices' }));
    expect(await screen.findByRole('button', { name: 'Re-syncing…' })).toBeDisabled();
    emitComplete();
    await waitFor(() => {
      expect(api.toast.warning).toHaveBeenCalledWith(expect.stringContaining('still no prices'));
    });

    // 2. Re-sync fails -> toast.error
    await user.click(screen.getByRole('button', { name: 'Re-sync prices' }));
    await waitFor(() => expect(api.market.sync).toHaveBeenCalledTimes(2));
    emitError('provider offline');
    await waitFor(() => {
      expect(api.toast.error).toHaveBeenCalledWith('Price re-sync failed: provider offline');
    });

    // 3. Re-sync closes gap -> toast.success
    hasGap = false;
    await user.click(screen.getByRole('button', { name: 'Re-sync prices' }));
    await waitFor(() => expect(api.market.sync).toHaveBeenCalledTimes(3));
    emitComplete();
    await waitFor(() => {
      expect(api.toast.success).toHaveBeenCalledWith('GAPX: prices updated.');
    });
  });

  it('styles ContributionChart Y-axis ticks for dark mode', async () => {
    renderPage(seedStandardPortfolio);
    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    const texts = screen.getByTestId('y-axis-ticks').querySelectorAll('text');
    expect(texts.length).toBeGreaterThan(0);
    for (const el of texts) {
      expect(el).toHaveClass('fill-muted-foreground');
    }
  });

  it('prevents slow storage.get from overwriting user edits and persists deleted-account reset', async () => {
    const user = userEvent.setup();
    let resolveStorage!: (v: string | null) => void;
    const slow = renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.storage.get.mockReturnValue(
        new Promise((r) => {
          resolveStorage = r;
        }),
      );
    });

    await user.click(screen.getByRole('radio', { name: '1M' }));
    resolveStorage(JSON.stringify({ period: '1Y', accountId: 'a1' }));
    expect(await screen.findByText('Close of 2026-02-20 → 2026-03-20')).toBeInTheDocument();
    slow.unmount();

    // Deleted account resets to 'all' and persists that reset on the next pref change.
    const deleted = renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'YTD', accountId: 'gone' }));
    });
    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All accounts' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '1M' }));
    expect(deleted.api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"accountIds":[]'));
    deleted.unmount();
  });

  it('refreshes today on window focus and respects settings.timezone', async () => {
    renderPage((deps) => {
      seedStandardPortfolio(deps);
      deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD', timezone: 'Asia/Singapore' }));
    });
    expect(await screen.findByText('Close of 2025-12-31 → 2026-03-20')).toBeInTheDocument();

    // 17:00Z is still 2026-03-20 in UTC, but 2026-03-21 01:00 in Asia/Singapore (UTC+8).
    vi.setSystemTime(new Date('2026-03-20T17:00:00Z'));
    const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    try {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      fireEvent(document, new Event('visibilitychange'));
      expect(screen.getByText('Close of 2025-12-31 → 2026-03-20')).toBeInTheDocument();

      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      fireEvent(document, new Event('visibilitychange'));
      expect(await screen.findByText('Close of 2025-12-31 → 2026-03-21')).toBeInTheDocument();

      // Advance across the next Asia/Singapore midnight and fire window focus.
      vi.setSystemTime(new Date('2026-03-21T17:00:00Z'));
      fireEvent(window, new Event('focus'));
      expect(await screen.findByText('Close of 2025-12-31 → 2026-03-22')).toBeInTheDocument();
    } finally {
      if (origVisibility) Object.defineProperty(document, 'visibilityState', origVisibility);
      else delete (document as { visibilityState?: string }).visibilityState;
    }
  });

  it('aborts in-flight resyncPrices on unmount without showing an error toast', async () => {
    const user = userEvent.setup();
    const unlistenComplete = vi.fn();
    const unlistenError = vi.fn();
    const page = renderPage((deps) => {
      deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
      deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
      deps.api.activities.getAll.mockResolvedValue([
        makeActivity({
          accountId: 'a1',
          date: new Date(2025, 11, 31),
          activityType: 'BUY',
          assetId: 'GAP',
          assetSymbol: 'GAPX',
          quantity: '10',
          unitPrice: '10',
          currency: 'SGD',
        }),
      ]);
      deps.api.quotes.getHistory.mockResolvedValue([
        makeQuote({ assetId: 'GAP', timestamp: '2025-12-31T00:00:00Z', close: 10, currency: 'SGD' }),
      ]);
      deps.api.events.portfolio.onUpdateComplete.mockResolvedValue(unlistenComplete);
      deps.api.events.portfolio.onUpdateError.mockResolvedValue(unlistenError);
      deps.api.market.sync.mockResolvedValue(undefined);
    });

    expect(await screen.findByText('Missing prices (1 holding)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Re-sync prices' }));
    await waitFor(() => expect(page.api.market.sync).toHaveBeenCalledTimes(1));

    page.unmount();
    await new Promise((r) => setTimeout(r, 0));
    expect(unlistenComplete).toHaveBeenCalledTimes(2);
    expect(unlistenError).toHaveBeenCalledTimes(1);
    expect(page.api.toast.error).not.toHaveBeenCalled();
  });

  it('pins null contribution rows to the bottom on asc/desc sort, normalizes negative-zero dust, and renders accessible Summary tooltips', async () => {
    const user = userEvent.setup();
    const zero = new Decimal(0);
    const dust = new Decimal('-0.001');
    const makeLine = (
      id: string,
      contributionPp: Decimal | null,
      overrides?: Partial<{ startValue: Decimal; endValue: Decimal; gain: Decimal; fxPp: Decimal | null }>,
    ) => ({
      key: `asset:${id}`,
      kind: 'asset' as const,
      id,
      currency: 'SGD',
      gaps: [],
      startValue: overrides?.startValue ?? new Decimal(100),
      endValue: overrides?.endValue ?? new Decimal(100),
      netFlows: zero,
      income: zero,
      grossIncome: zero,
      feesAndTaxes: zero,
      priceEffect: zero,
      fxEffect: zero,
      gain: overrides?.gain ?? zero,
      contributionPp,
      pricePp: contributionPp,
      fxPp: overrides?.fxPp ?? (contributionPp === null ? null : zero),
      incomePp: contributionPp === null ? null : zero,
      residual: zero,
      reconciled: true,
      averageCapital: new Decimal(100),
      averageWeightPct: new Decimal(25),
      standaloneReturnPct: zero,
      startPrice: new Decimal(100),
      endPrice: new Decimal(100),
      closed: false,
      daily: [],
    });

    vi.mocked(attributeModule.attribute).mockReturnValueOnce({
      baseCurrency: 'SGD',
      start: '2025-12-31',
      end: '2026-03-20',
      lines: [
        makeLine('NULL_A', null, { startValue: dust, endValue: dust, gain: dust }),
        makeLine('NEG', new Decimal(-2), { gain: new Decimal('-0.005'), fxPp: new Decimal('-0.005') }),
        makeLine('NULL_B', null),
        makeLine('POS', new Decimal(5), { fxPp: dust }),
      ],
      total: {
        startValue: new Decimal(200),
        endValue: new Decimal(203),
        netFlows: zero,
        externalFlows: zero,
        income: zero,
        grossIncome: zero,
        feesAndTaxes: zero,
        priceEffect: dust,
        fxEffect: zero,
        gain: dust,
        contributionPp: new Decimal(3),
        pricePp: new Decimal(3),
        fxPp: dust,
        incomePp: zero,
        residual: zero,
        reconciled: true,
      },
      averageCapital: new Decimal(200),
      daily: [],
      fxGaps: {},
      warnings: [],
    });

    renderPage(seedStandardPortfolio);
    expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();

    const getBodyNames = () =>
      within(screen.getByRole('table').querySelector('tbody')!)
        .getAllByRole('row')
        .map((row) => row.querySelector('td')!.textContent?.trim());

    // Descending: POS (5%), NEG (-2%), then both null rows at bottom.
    expect(getBodyNames().slice(0, 2)).toEqual(['POS', 'NEG']);
    expect(getBodyNames().slice(2).sort()).toEqual(['NULL_A', 'NULL_B']);

    // Ascending: NEG (-2%), POS (5%), then both null rows STILL at bottom.
    await user.click(screen.getByRole('button', { name: 'Contribution' }));
    expect(getBodyNames().slice(0, 2)).toEqual(['NEG', 'POS']);
    expect(getBodyNames().slice(2).sort()).toEqual(['NULL_A', 'NULL_B']);

    // Negative-zero dust (-0.001) never renders as "-0.00" or "-0.00%" in table (incl. tfoot), Summary, or chart tooltip; -0.005 still rounds to −0.01.
    const tableText = screen.getByRole('table').textContent ?? '';
    expect(tableText).not.toContain('-0.00');
    expect(tableText).toContain('−0.01%');
    expect(screen.getByText(/Total return was \+3\.00% this period\./)).toBeInTheDocument();
    const summaryGain = screen.getByText('Total gain', { selector: 'span' });
    expect(summaryGain.textContent).toMatch(/0\.00/);
    expect(summaryGain.textContent).not.toContain('-0.00');
    const chartTooltip = screen.getByTestId('chart-tooltip-content');
    expect(chartTooltip).toHaveTextContent('FX');
    expect(chartTooltip).toHaveTextContent('0.00%');
    expect(chartTooltip.textContent).not.toContain('-0.00');

    // Summary uses focusable, left-aligned button triggers with role="tooltip" content instead of native title attributes.
    const simpleBtn = screen.getByRole('button', { name: /Simple return on average capital/ });
    const twrBtn = screen.getByRole('button', { name: /Wealthfolio TWR/ });
    expect(simpleBtn).not.toHaveAttribute('title');
    expect(twrBtn).not.toHaveAttribute('title');
    expect(simpleBtn).toHaveClass('text-left');
    expect(twrBtn).toHaveClass('text-left');
    const tooltips = screen.getAllByRole('tooltip');
    expect(tooltips.some((t) => /Total gain ÷ average daily portfolio value/.test(t.textContent ?? ''))).toBe(true);
    expect(tooltips.some((t) => /Time-weighted return/.test(t.textContent ?? ''))).toBe(true);
  });
  describe('UI polish', () => {
    it('shows a Price / FX / Income breakdown strip in Summary, coloured by rounded display value, next to the FX headline', async () => {
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(
        fakeResult([fakeLine({ id: 'EQ', currency: 'USD', priceEffect: D(1280), pricePp: D('10.5') })], {
          priceEffect: D(1280),
          pricePp: D('10.5'),
          fxEffect: D(-300),
          fxPp: D('-2.46'),
          income: D('0.004'), // rounds to 0.00
          incomePp: D('0.004'),
        }),
      );
      renderPage(seedStandardPortfolio);

      // The plain-language headline stays.
      expect(await screen.findByText('Currency moves contributed −2.46% this period.')).toBeInTheDocument();

      const items = within(screen.getByRole('list', { name: 'Return breakdown' })).getAllByRole('listitem');
      expect(items).toHaveLength(3);
      expect(items.map((li) => li.firstElementChild?.textContent)).toEqual(['Price', 'FX', 'Income']);

      const [price, fx, income] = items;
      expect(within(price).getByText(sgdText(1280))).toHaveClass('text-success');
      expect(within(price).getByText('+10.50%')).toHaveClass('text-success');
      expect(within(fx).getByText(sgdText(-300))).toHaveClass('text-destructive');
      expect(within(fx).getByText('−2.46%')).toHaveClass('text-destructive');
      for (const el of [within(income).getByText(sgdText(0)), within(income).getByText('0.00%')]) {
        expect(el).not.toHaveClass('text-success');
        expect(el).not.toHaveClass('text-destructive');
        expect(el).toHaveClass('text-muted-foreground');
      }
    });

    it('shows – for uncomputable breakdown percentages', async () => {
      renderPage((deps) => {
        deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
        deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
        deps.api.activities.getAll.mockResolvedValue([]);
      });
      expect(await screen.findByText(/No capital was invested/)).toBeInTheDocument();
      const items = within(screen.getByRole('list', { name: 'Return breakdown' })).getAllByRole('listitem');
      for (const li of items) expect(within(li).getByText('–')).toBeInTheDocument();
    });

    it('mutes rounded-zero cells and uses – (with an sr-only label) for structurally non-applicable components', async () => {
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(
        fakeResult(
          [
            fakeLine({ id: 'BASE_EQ', priceEffect: D(500), pricePp: D(4), gain: D(500), contributionPp: D(4) }),
            fakeLine({
              id: 'FOR_EQ',
              currency: 'USD',
              fxEffect: D(-300),
              fxPp: D('-2.4'),
              priceEffect: D('0.004'), // rounds to 0.00
              pricePp: D('0.004'),
              gain: D('-299.996'),
              contributionPp: D('-2.4'),
            }),
            fakeLine({ id: 'SGD', kind: 'cash', currency: 'SGD' }),
            // Non-zero values on an "N/A" component are never hidden behind a dash.
            fakeLine({ id: 'USD', kind: 'cash', currency: 'USD', fxEffect: D(-10), fxPp: D('-0.1'), income: D(5), incomePp: D('0.05') }),
          ],
          { priceEffect: D(500), pricePp: D(4), fxEffect: D(-310), fxPp: D('-3.1'), income: D(5), incomePp: D('0.05') },
        ),
      );
      renderPage(seedStandardPortfolio);
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();

      // Base-currency holding: FX effect is N/A; zero income is muted, incl. its % line.
      const base = cellsOf(rowOf('BASE_EQ'));
      expect(base[FX]).toHaveTextContent('–');
      expect(within(base[FX]).getByText('Not applicable')).toHaveClass('sr-only');
      expect(base[FX]).toHaveClass('text-muted-foreground');
      expect(base[PRICE]).toHaveTextContent('+500.00');
      expect(base[PRICE]).toHaveClass('text-success');
      expect(base[INCOME]).toHaveTextContent('0.00');
      expect(base[INCOME]).not.toHaveTextContent('–');
      expect(base[INCOME]).toHaveClass('text-muted-foreground');
      expect(base[INCOME].querySelector('div')).toHaveClass('text-muted-foreground');

      // Foreign holding: FX is real; a price effect that rounds to 0.00 / 0.00% is muted, not coloured.
      const foreign = cellsOf(rowOf('FOR_EQ'));
      expect(foreign[FX]).toHaveTextContent('-300.00');
      expect(foreign[FX]).toHaveClass('text-destructive');
      expect(foreign[PRICE]).toHaveClass('text-muted-foreground');
      expect(foreign[PRICE]).not.toHaveClass('text-destructive');
      expect(foreign[PRICE]).not.toHaveClass('text-success');
      expect(foreign[PRICE].querySelector('div')).toHaveTextContent('0.00%');
      expect(foreign[PRICE].querySelector('div')).toHaveClass('text-muted-foreground');

      // Base-currency cash: Price, FX and Income are all N/A, and it gets no FX tooltip.
      expect(within(rowOf('Cash SGD')).queryByRole('tooltip')).not.toBeInTheDocument();
      const baseCash = cellsOf(rowOf('Cash SGD'));
      for (const i of [INCOME, PRICE, FX]) expect(baseCash[i]).toHaveTextContent('–');
      expect(baseCash[7]).toHaveClass('text-muted-foreground'); // zero gain

      // Foreign cash: Price is N/A; real FX and (non-zero) income still show.
      const foreignCash = cellsOf(rowOf('Cash USD'));
      expect(foreignCash[PRICE]).toHaveTextContent('–');
      expect(foreignCash[FX]).toHaveTextContent('-10.00');
      expect(foreignCash[INCOME]).toHaveTextContent('+5.00');
      expect(foreignCash[INCOME]).not.toHaveTextContent('–');

      // The Total row never uses N/A dashes.
      const footer = screen.getByRole('table').querySelector('tfoot')!;
      expect(within(footer).queryByText('Not applicable')).not.toBeInTheDocument();
      expect(footer).toHaveTextContent('Total');
    });

    it('shows the period FX move in an accessible tooltip on foreign holding currency badges only', async () => {
      renderPage(seedStandardPortfolio);
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();

      const foreign = rowOf('Global Equity Index Fund Class A');
      const badge = within(foreign).getByRole('button', { name: 'USD' });
      expect(badge).toBeEnabled();
      expect(badge).not.toHaveAttribute('tabindex', '-1');
      badge.focus();
      expect(badge).toHaveFocus();
      // 1.35 on 2025-12-31 → 1.3 on 2026-03-20 (units of base per 1 USD): −3.70%.
      expect(within(foreign).getByRole('tooltip')).toHaveTextContent('USD / SGD: 1.35 → 1.3 (−3.70%)');

      // Base-currency holdings and cash get no currency badge or FX tooltip.
      expect(within(rowOf('D05')).queryByRole('tooltip')).not.toBeInTheDocument();
      expect(within(rowOf('D05')).queryByRole('button', { name: 'SGD' })).not.toBeInTheDocument();
      expect(within(screen.getByRole('table')).getAllByRole('tooltip')).toHaveLength(1);
    });

    it('shows the FX move on foreign cash lines too', async () => {
      renderPage((deps) => {
        seedStandardPortfolio(deps);
        deps.api.activities.getAll.mockResolvedValue([
          makeActivity({
            accountId: 'a1',
            date: new Date(2025, 11, 31),
            activityType: 'DEPOSIT',
            assetId: '$CASH-USD',
            amount: '1000',
            currency: 'USD',
            accountCurrency: 'SGD',
          }),
        ]);
      });
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      const cash = rowOf('Cash USD');
      expect(within(cash).getByRole('button', { name: 'USD' })).toBeInTheDocument();
      expect(within(cash).getByRole('tooltip')).toHaveTextContent('USD / SGD: 1.35 → 1.3 (−3.70%)');
    });

    it('carries the last rate forward (like the engine) when the exact start/end day has none', async () => {
      const gapDays = new Set(['2025-12-31', '2026-03-20']); // start and end both missing
      renderPage((deps) => {
        seedStandardPortfolio(deps);
        deps.api.exchangeRates.getRatesForDates.mockImplementation(async (pairs) =>
          pairs.map((p) =>
            gapDays.has(p.date) ? { ...p, rate: null, error: 'no rate' } : { ...p, rate: p.date >= '2026-03-01' ? 1.3 : 1.35, error: null },
          ),
        );
      });
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      const foreign = rowOf('Global Equity Index Fund Class A');
      expect(within(foreign).getByRole('tooltip')).toHaveTextContent('USD / SGD: 1.35 → 1.3 (−3.70%)');
    });

    describe('fxMoveLabel', () => {
      const series = {
        JPY: [
          { date: '2026-01-02', value: '0.00675' },
          { date: '2026-03-20', value: 0.00612 },
        ],
      };
      it('formats the move with a true minus sign', () => {
        expect(fxMoveLabel(series, 'JPY', 'USD', '2026-01-02', '2026-03-20')).toBe('JPY / USD: 0.00675 → 0.00612 (−9.33%)');
      });
      it('back-fills before the first point and carries forward after the last', () => {
        expect(fxMoveLabel(series, 'JPY', 'USD', '2026-01-01', '2026-04-01')).toBe('JPY / USD: 0.00675 → 0.00612 (−9.33%)');
      });
      it('returns null for unknown currencies, empty series and non-positive rates', () => {
        expect(fxMoveLabel(series, 'EUR', 'USD', '2026-01-02', '2026-03-20')).toBeNull();
        expect(fxMoveLabel({ EUR: [] }, 'EUR', 'USD', '2026-01-02', '2026-03-20')).toBeNull();
        expect(fxMoveLabel({ EUR: [{ date: '2026-01-02', value: 0 }] }, 'EUR', 'USD', '2026-01-02', '2026-03-20')).toBeNull();
      });
    });

    describe('niceAxis', () => {
      it.each([
        [0, 0, [0, 1]],
        [-3, 7, [-4, 8]],
        [-1.2, 0, [-1.25, 0]],
        [0, 0.003, [0, 0.003]],
        [0, 1e12, [0, 1e12]],
      ])('spans %d..%d with 0 as a tick', (min, max, domain) => {
        const axis = niceAxis(min, max);
        expect(axis.domain).toEqual(domain);
        expect(axis.ticks).toContain(0);
        expect(axis.ticks.length).toBeGreaterThanOrEqual(2);
        expect(axis.ticks.length).toBeLessThanOrEqual(8);
        expect(axis.domain[0]).toBeLessThanOrEqual(min);
        expect(axis.domain[1]).toBeGreaterThanOrEqual(max);
      });
    });

    it('keeps the Holding column sticky for horizontal scroll', async () => {
      renderPage(seedStandardPortfolio);
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      const table = screen.getByRole('table');
      const sticky = [
        screen.getByRole('columnheader', { name: 'Holding' }),
        ...Array.from(table.querySelectorAll('tbody tr')).map((r) => r.querySelector('td')!),
        table.querySelector('tfoot td')!,
      ];
      for (const el of sticky) {
        expect(el).toHaveClass('sticky');
        expect(el).toHaveClass('left-0');
        expect(el.className).toMatch(/\bbg-(card|muted)\b/);
      }
      expect(sticky[0]).toHaveClass('bg-card');
      expect(sticky[1]).toHaveClass('bg-card');
    });

    it('orders the chart legend Price, FX, Income, and tightens row height', async () => {
      const lines = Array.from({ length: 6 }, (_, i) =>
        fakeLine({ id: `L${i}`, contributionPp: D(i), pricePp: D(i), priceEffect: D(i), gain: D(i) }),
      );
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(fakeResult(lines, { contributionPp: D(15), pricePp: D(15) }));
      renderPage(seedStandardPortfolio);
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();

      expect(screen.getByTestId('chart-legend')).toHaveAttribute('data-legend-order', 'price,fx,income');
      expect(screen.getByTestId('contribution-chart')).toHaveStyle({ height: `${5 * 26 + 60}px` });
    });

    it('fits the X axis domain and ticks to the stacked bars', async () => {
      const axis = () => {
        const el = screen.getByTestId('x-axis-sample');
        return {
          domain: JSON.parse(el.getAttribute('data-domain')!) as number[],
          ticks: JSON.parse(el.getAttribute('data-ticks')!) as number[],
        };
      };

      // Mixed signs: positives stack to 1.2, negatives to -0.3 → one nice step (0.5) beyond each end.
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(
        fakeResult([fakeLine({ id: 'MIX', pricePp: D('1.2'), fxPp: D('-0.3'), contributionPp: D('0.9') })], { contributionPp: D('0.9') }),
      );
      const mixed = renderPage(seedStandardPortfolio);
      await screen.findByTestId('x-axis-sample');
      expect(axis()).toEqual({ domain: [-0.5, 1.5], ticks: [-0.5, 0, 0.5, 1, 1.5] });
      mixed.unmount();

      // Positive only: no empty left half, and the right edge sits right after the longest bar.
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(
        fakeResult([fakeLine({ id: 'POS', pricePp: D('1.23'), contributionPp: D('1.23') })], { contributionPp: D('1.23') }),
      );
      const positive = renderPage(seedStandardPortfolio);
      await screen.findByTestId('x-axis-sample');
      expect(axis()).toEqual({ domain: [0, 1.25], ticks: [0, 0.25, 0.5, 0.75, 1, 1.25] });
      positive.unmount();

      // All zero still yields a usable axis.
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(fakeResult([fakeLine({ id: 'NIL' })]));
      renderPage(seedStandardPortfolio);
      await screen.findByTestId('x-axis-sample');
      expect(axis().domain).toEqual([0, 1]);
    });
  });

  describe('analytics views and drilldown', () => {
    it('merges LONG and Cash USD into one USD row when Group by is switched to Currency and persists groupBy', async () => {
      const user = userEvent.setup();
      const { api } = renderPage((deps) => {
        seedStandardPortfolio(deps);
        deps.api.activities.getAll.mockResolvedValue([
          makeActivity({
            accountId: 'a1',
            date: new Date(2025, 11, 31),
            activityType: 'DEPOSIT',
            assetId: '$CASH-USD',
            amount: '500',
            currency: 'USD',
            accountCurrency: 'SGD',
          }),
          makeActivity({
            accountId: 'a1',
            date: new Date(2025, 11, 31),
            activityType: 'BUY',
            assetId: 'LOCAL',
            assetSymbol: 'D05',
            assetName: 'DBS Group',
            quantity: '100',
            unitPrice: '40',
            currency: 'SGD',
          }),
          makeActivity({
            accountId: 'a1',
            date: new Date(2025, 11, 31),
            activityType: 'BUY',
            assetId: 'LONG',
            assetSymbol: '0P0001AF7U',
            assetName: 'Global Equity Index Fund Class A',
            quantity: '60',
            unitPrice: '100',
            currency: 'USD',
            accountCurrency: 'SGD',
            fxRate: '1',
          }),
        ]);
      });

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      const tbody = () => within(screen.getByRole('table').querySelector('tbody')!);
      expect(tbody().getByText('Global Equity Index Fund Class A')).toBeInTheDocument();
      expect(tbody().getByText('Cash USD')).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText('Group by'), 'currency');
      await waitFor(() => {
        expect(tbody().queryByText('Global Equity Index Fund Class A')).not.toBeInTheDocument();
      });
      expect(tbody().queryByText('Cash USD')).not.toBeInTheDocument();
      expect(tbody().getByText('USD')).toBeInTheDocument();
      expect(api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"groupBy":"currency"'));

      // Switching to Asset type produces mixed-currency group rows where FX is not marked N/A.
      await user.selectOptions(screen.getByLabelText('Group by'), 'assetType');
      const equityCells = cellsOf(rowOf('Equity'));
      expect(within(equityCells[FX]).queryByText('Not applicable')).not.toBeInTheDocument();
    });

    it('switches chart view to Over time and renders CumulativeChart', async () => {
      const user = userEvent.setup();
      const { api } = renderPage(seedStandardPortfolio);

      expect(await screen.findByTestId('composed-chart')).toHaveAttribute('data-layout', 'vertical');
      expect(screen.queryByTestId('chart-line')).not.toBeInTheDocument();

      await user.click(screen.getByRole('radio', { name: 'Over time' }));
      expect(await screen.findByTestId('chart-line')).toBeInTheDocument();
      expect(screen.getByTestId('composed-chart')).not.toHaveAttribute('data-layout', 'vertical');
      expect(api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"chartView":"cumulative"'));
    });

    it('opens HoldingDrawer with full name, Income tooltip, and Closed badge on a holding row and closes via Escape', async () => {
      const user = userEvent.setup();
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(
        fakeResult([
          fakeLine({
            id: 'LOCAL',
            currency: 'SGD',
            income: D(80),
            grossIncome: D(100),
            feesAndTaxes: D(-20),
            incomePp: D(8),
            gain: D(80),
            contributionPp: D(8),
            closed: true,
          }),
        ]),
      );
      renderPage(seedStandardPortfolio);

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      const localRow = rowOf('D05');
      expect(within(localRow).getByText('Closed')).toBeInTheDocument();
      expect(within(localRow).getByText('DBS Group')).toBeInTheDocument();

      const incomeCell = cellsOf(localRow)[INCOME];
      const incomeTooltip = within(incomeCell).getByRole('tooltip');
      expect(incomeTooltip).toHaveTextContent('Gross income');
      expect(incomeTooltip).toHaveTextContent('+100.00');
      expect(incomeTooltip).toHaveTextContent('Fees & taxes');
      expect(incomeTooltip).toHaveTextContent('-20.00');

      await user.click(within(localRow).getByRole('button', { name: 'D05' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('D05')).toBeInTheDocument();
      expect(within(dialog).getByText('DBS Group')).toBeInTheDocument();

      await user.keyboard('{Escape}');
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('displays – in Return and Avg weight for short or zero-average-capital holdings without inverting signs', async () => {
      const user = userEvent.setup();
      vi.mocked(attributeModule.attribute).mockReturnValueOnce({
        ...fakeResult(
          [
            fakeLine({
              id: 'SHORT',
              currency: 'SGD',
              startValue: D(-500),
              endValue: D(-550),
              priceEffect: D(-50),
              gain: D(-50),
              contributionPp: null,
              pricePp: null,
              fxPp: null,
              incomePp: null,
              averageCapital: D(-500),
              averageWeightPct: null,
              standaloneReturnPct: null,
            }),
            fakeLine({
              id: 'LONG',
              currency: 'SGD',
              startValue: D(100),
              endValue: D(110),
              priceEffect: D(10),
              gain: D(10),
              contributionPp: null,
              pricePp: null,
              fxPp: null,
              incomePp: null,
              averageCapital: D(100),
              averageWeightPct: D(20),
              standaloneReturnPct: D(10),
            }),
          ],
          {
            startValue: D(-400),
            endValue: D(-440),
            priceEffect: D(-40),
            gain: D(-40),
            contributionPp: null,
            pricePp: null,
            fxPp: null,
            incomePp: null,
          },
        ),
        averageCapital: D(-400),
      });

      renderPage(seedStandardPortfolio);
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();

      const shortCells = cellsOf(rowOf('SHORT'));
      expect(shortCells[7]).toHaveTextContent('-50.00');
      expect(shortCells[7]).toHaveClass('text-destructive');
      expect(shortCells[9]).toHaveTextContent('–');
      expect(shortCells[10]).toHaveTextContent('–');

      const footerCells = Array.from(screen.getByRole('table').querySelectorAll('tfoot td'));
      expect(footerCells[9]).toHaveTextContent('–');
      expect(footerCells[10]).toHaveTextContent('–');

      // Sorting by Avg weight / Return pins null rows to the bottom in both directions.
      const bodyLabels = () =>
        within(screen.getByRole('table').querySelector('tbody')!)
          .getAllByRole('row')
          .map((r) => r.querySelector('td')!.textContent);
      await user.click(screen.getByRole('button', { name: 'Avg weight' }));
      expect(bodyLabels()[0]).toContain('Global Equity Index Fund Class A');
      expect(bodyLabels()[1]).toContain('SHORT');
      await user.click(screen.getByRole('button', { name: 'Avg weight' }));
      expect(bodyLabels()[0]).toContain('Global Equity Index Fund Class A');
      expect(bodyLabels()[1]).toContain('SHORT');

      await user.click(screen.getByRole('button', { name: 'Return' }));
      expect(bodyLabels()[0]).toContain('Global Equity Index Fund Class A');
      expect(bodyLabels()[1]).toContain('SHORT');
    });
  });

  describe('Plan 3 host integration and toolbar', () => {
    it('migrates legacy accountId prefs to accountIds and falls back to All accounts for deleted IDs', async () => {
      const user = userEvent.setup();
      const seedTwoAccounts = (deps: ReturnType<typeof makeAddonContext>) => {
        seedStandardPortfolio(deps);
        deps.api.accounts.getAll.mockResolvedValue([
          makeAccount({ id: 'a1', name: 'Main Brokerage', trackingMode: 'TRANSACTIONS' }),
          makeAccount({ id: 'a3', name: 'Secondary Brokerage', trackingMode: 'TRANSACTIONS' }),
        ]);
        deps.api.activities.getAll.mockResolvedValue([
          makeActivity({
            accountId: 'a1',
            date: new Date(2025, 11, 31),
            activityType: 'BUY',
            assetId: 'LOCAL',
            assetSymbol: 'D05',
            assetName: 'DBS Group',
            quantity: '100',
            unitPrice: '40',
            currency: 'SGD',
          }),
          makeActivity({
            accountId: 'a3',
            date: new Date(2025, 11, 31),
            activityType: 'BUY',
            assetId: 'SEC1',
            assetSymbol: 'MSFT',
            assetName: 'Microsoft',
            quantity: '5',
            unitPrice: '300',
            currency: 'SGD',
          }),
        ]);
        deps.api.quotes.getHistory.mockImplementation(async (id) => [
          makeQuote({ assetId: id, timestamp: '2025-12-31T00:00:00Z', close: 100, currency: 'SGD' }),
          makeQuote({ assetId: id, timestamp: '2026-03-20T00:00:00Z', close: 110, currency: 'SGD' }),
        ]);
      };

      const migrated = renderPage((deps) => {
        seedTwoAccounts(deps);
        deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'YTD', accountId: 'a1' }));
      });
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Main Brokerage' })).toBeInTheDocument();
      const tbody = () => within(screen.getByRole('table').querySelector('tbody')!);
      expect(tbody().getByText('D05')).toBeInTheDocument();
      expect(tbody().queryByText('MSFT')).not.toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: '1M' }));
      await waitFor(() => {
        expect(migrated.api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"accountIds":["a1"]'));
      });
      expect(migrated.api.storage.set.mock.calls.at(-1)?.[1]).not.toContain('"accountId":');
      migrated.unmount();

      const deleted = renderPage((deps) => {
        seedTwoAccounts(deps);
        deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'YTD', accountIds: ['deleted-1', 'deleted-2'] }));
      });
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'All accounts' })).toBeInTheDocument();
      expect(tbody().getByText('D05')).toBeInTheDocument();
      expect(tbody().getByText('MSFT')).toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: '1M' }));
      await waitFor(() => {
        expect(deleted.api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"accountIds":[]'));
      });
      deleted.unmount();

      const partial = renderPage((deps) => {
        seedTwoAccounts(deps);
        deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'YTD', accountIds: ['a1', 'deleted-1'] }));
      });
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Main Brokerage' })).toBeInTheDocument();
      expect(tbody().getByText('D05')).toBeInTheDocument();
      expect(tbody().queryByText('MSFT')).not.toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: '1M' }));
      await waitFor(() => {
        expect(partial.api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"accountIds":["a1"]'));
      });
      partial.unmount();
    });

    it('masks all monetary amounts when useBalancePrivacy is hidden, keeps % visible, and never calls toggleBalanceVisibility', async () => {
      const user = userEvent.setup();
      setMockBalanceHidden(true);
      const writeText = vi.fn().mockResolvedValue(undefined);
      const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      try {
        vi.mocked(attributeModule.attribute).mockReturnValueOnce(
          fakeResult(
            [
              fakeLine({
                id: 'LOCAL',
                currency: 'SGD',
                startValue: D(1000),
                endValue: D(1200),
                netFlows: D(50),
                income: D(30),
                grossIncome: D(40),
                feesAndTaxes: D(-10),
                priceEffect: D(120),
                fxEffect: ZERO,
                gain: D(150),
                contributionPp: D(15),
                pricePp: D(12),
                fxPp: ZERO,
                incomePp: D(3),
                averageWeightPct: D(80),
                standaloneReturnPct: D(15),
                startPrice: D(40),
                endPrice: D(45),
                daily: [{ date: '2026-01-01', priceEffect: D(120), fxEffect: ZERO, income: D(30), gain: D(150), value: D(1200) }],
              }),
              fakeLine({ id: 'SGD', kind: 'cash', currency: 'SGD' }),
            ],
            {
              startValue: D(1100),
              endValue: D(1300),
              netFlows: D(50),
              income: D(30),
              grossIncome: D(40),
              feesAndTaxes: D(-10),
              priceEffect: D(120),
              fxEffect: ZERO,
              gain: D(150),
              contributionPp: D(15),
              pricePp: D(12),
              fxPp: ZERO,
              incomePp: D(3),
            },
          ),
        );

        const { api } = renderPage(seedStandardPortfolio);
        expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();

        // Summary masks money (Price, FX, Income, plus Gross income & Fees & taxes in tooltip) without sign/zero tone classes while keeping % visible.
        const breakdown = within(screen.getByRole('list', { name: 'Return breakdown' }));
        const breakdownMasks = breakdown.getAllByText('••••');
        expect(breakdownMasks).toHaveLength(5);
        for (const el of breakdownMasks) {
          expect(el).not.toHaveClass('text-success');
          expect(el).not.toHaveClass('text-destructive');
          expect(el).not.toHaveClass('text-muted-foreground');
        }
        const totalGainSpan = screen.getByText('Total gain', { selector: 'span' }).querySelector('span')!;
        expect(totalGainSpan).toHaveTextContent('••••');
        expect(totalGainSpan).not.toHaveClass('text-success');
        expect(totalGainSpan).not.toHaveClass('text-destructive');
        expect(breakdown.getByText('+12.00%')).toHaveClass('text-success');
        expect(breakdown.getByText('+3.00%')).toHaveClass('text-success');

        // CSV Export and Copy are disabled and never emit unmasked data.
        const exportBtn = screen.getByRole('button', { name: 'Export CSV' });
        const copyBtn = screen.getByRole('button', { name: 'Copy CSV' });
        expect(exportBtn).toBeDisabled();
        expect(copyBtn).toBeDisabled();
        expect(exportBtn).toHaveAttribute('title', 'Disabled while balances are hidden');
        expect(copyBtn).toHaveAttribute('title', 'Disabled while balances are hidden');
        await user.click(exportBtn);
        await user.click(copyBtn);
        expect(api.files.openSaveDialog).not.toHaveBeenCalled();
        expect(writeText).not.toHaveBeenCalled();

        // Table row masks Start, End, Net flows, Income (+ tooltip), Price effect, Gain, and omits money tone classes.
        const row = cellsOf(rowOf('D05'));
        for (const idx of [1, 2, 3, INCOME, PRICE, 7]) {
          expect(row[idx]).toHaveTextContent('••••');
          expect(row[idx]).not.toHaveClass('text-success');
          expect(row[idx]).not.toHaveClass('text-destructive');
        }
        expect(row[PRICE]).toHaveTextContent('+12.00%');
        expect(row[PRICE].querySelector('div')).toHaveClass('text-success');
        expect(row[8]).toHaveTextContent('+15.00%');
        expect(row[8]).toHaveClass('text-success');
        expect(row[9]).toHaveTextContent('80.00%');
        expect(row[9]).not.toHaveTextContent('+80.00%');
        expect(row[10]).toHaveTextContent('+15.00%');

        const incomeTooltip = within(row[INCOME]).getByRole('tooltip');
        expect(incomeTooltip).toHaveTextContent('••••');
        expect(incomeTooltip).not.toHaveTextContent('40.00');
        expect(incomeTooltip).not.toHaveTextContent('10.00');

        // Footer Total masks monetary columns without coloring them, keeps % visible.
        const footerCells = cellsOf(screen.getByRole('table').querySelector('tfoot tr')!);
        for (const idx of [1, 2, 3, INCOME, PRICE, FX, 7]) {
          expect(footerCells[idx]).toHaveTextContent('••••');
          expect(footerCells[idx]).not.toHaveClass('text-success');
          expect(footerCells[idx]).not.toHaveClass('text-destructive');
        }
        expect(footerCells[8]).toHaveTextContent('+15.00%');

        // Structurally N/A dashes stay dashes on base cash.
        const cashRow = cellsOf(rowOf('Cash SGD'));
        expect(cashRow[PRICE]).toHaveTextContent('–');
        expect(cashRow[FX]).toHaveTextContent('–');

        // ContributionChart in base currency mode hides axis and masks tooltip values.
        await user.click(screen.getByRole('button', { name: 'SGD' }));
        expect(screen.getByTestId('x-axis-sample')).toHaveAttribute('data-hide', 'true');
        expect(screen.getByTestId('chart-tooltip-content')).toHaveTextContent('••••');

        // CumulativeChart in base currency mode hides Y axis and masks tooltip values.
        await user.click(screen.getByRole('radio', { name: 'Over time' }));
        expect(await screen.findByTestId('chart-line')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'SGD' }));
        expect(screen.getByTestId('y-axis-sample')).toHaveAttribute('data-hide', 'true');
        expect(screen.getByTestId('chart-tooltip-content')).toHaveTextContent('••••');

        // HoldingDrawer masks monetary values while keeping % move visible.
        await user.click(within(rowOf('D05')).getByRole('button', { name: 'D05' }));
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('•••• (+12.50%)');
        expect(dialog).not.toHaveTextContent('150.00');

        // Strictly read-only hook usage.
        expect(mockToggleBalanceVisibility).not.toHaveBeenCalled();
      } finally {
        if (origClipboard) Object.defineProperty(navigator, 'clipboard', origClipboard);
        else delete (navigator as { clipboard?: unknown }).clipboard;
      }
    });

    it('masks reconciliation failure residuals in alert and row aria-label when balances are hidden', async () => {
      setMockBalanceHidden(true);
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(
        fakeResult([fakeLine({ id: 'BAD', currency: 'USD', residual: D(-5), reconciled: false })], { residual: D(-5), reconciled: false }),
      );
      renderPage(seedStandardPortfolio);

      const alertTitle = await screen.findByText('Reconciliation failed');
      const alert = alertTitle.closest('[role="alert"]')!;
      expect(alert).toHaveTextContent('price + FX + income is off by ••••');
      expect(alert).toHaveTextContent('Portfolio total is off from (end − start − external flows) by ••••');
      expect(alert).not.toHaveTextContent('5.00');
      expect(screen.getByLabelText('Does not reconcile (off by ••••)')).toBeInTheDocument();
    });

    it('filters rows with TableToolbar without altering footer totals and exports/copies filtered CSV', async () => {
      const user = userEvent.setup();
      const writeText = vi.fn().mockResolvedValue(undefined);
      const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      try {
        vi.mocked(attributeModule.attribute).mockReturnValueOnce(
          fakeResult(
            [
              fakeLine({
                id: 'LOCAL',
                currency: 'SGD',
                gain: D(500),
                contributionPp: D(5),
                priceEffect: D(500),
                pricePp: D(5),
              }),
              fakeLine({
                id: 'LONG',
                currency: 'USD',
                gain: D(-100),
                contributionPp: D(-1),
                priceEffect: D(-100),
                pricePp: D(-1),
                closed: true,
              }),
              fakeLine({ id: 'SGD', kind: 'cash', currency: 'SGD' }),
            ],
            { gain: D(400), contributionPp: D(4), priceEffect: D(400), pricePp: D(4), startValue: D(10000), endValue: D(10400) },
          ),
        );

        const { api } = renderPage(seedStandardPortfolio);
        expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();

        const footerText = () => screen.getByRole('table').querySelector('tfoot')!.textContent;
        const initialFooter = footerText();
        const tbody = () => within(screen.getByRole('table').querySelector('tbody')!);
        expect(tbody().getByText('Cash SGD')).toBeInTheDocument();
        expect(tbody().getByText('D05')).toBeInTheDocument();
        expect(tbody().getByText('Global Equity Index Fund Class A')).toBeInTheDocument();

        // Hide cash removes Cash SGD while preserving footer total.
        await user.click(screen.getByRole('switch', { name: 'Hide cash' }));
        expect(tbody().queryByText('Cash SGD')).not.toBeInTheDocument();
        expect(footerText()).toBe(initialFooter);

        // Search matches fullNames[row.id] ('DBS Group' -> D05) while preserving footer total.
        await user.type(screen.getByRole('searchbox', { name: 'Search holdings' }), 'dbs group');
        expect(tbody().getByText('D05')).toBeInTheDocument();
        expect(tbody().queryByText('Global Equity Index Fund Class A')).not.toBeInTheDocument();
        expect(footerText()).toBe(initialFooter);

        // Export CSV exports the filtered row (D05) plus the portfolio Total row.
        await user.click(screen.getByRole('button', { name: 'Export CSV' }));
        await waitFor(() => {
          expect(api.files.openSaveDialog).toHaveBeenCalledTimes(1);
        });
        const [csvArg, filenameArg] = api.files.openSaveDialog.mock.calls[0];
        expect(filenameArg).toBe('portfolio-insights-2025-12-31-to-2026-03-20.csv');
        expect(csvArg).toContain('D05,SGD');
        expect(csvArg).not.toContain('Global Equity Index Fund Class A');
        expect(csvArg).toContain('Total,SGD,10000.00,10400.00');
        expect(api.toast.success).toHaveBeenCalledWith(`Saved ${filenameArg}.`);

        // Copy CSV copies the same CSV to clipboard.
        await user.click(screen.getByRole('button', { name: 'Copy CSV' }));
        await waitFor(() => {
          expect(writeText).toHaveBeenCalledWith(csvArg);
        });
        expect(api.toast.success).toHaveBeenCalledWith('CSV copied to clipboard.');

        // Currency filter + Hide closed when search is cleared.
        await user.clear(screen.getByRole('searchbox', { name: 'Search holdings' }));
        await user.click(screen.getByRole('switch', { name: 'Hide closed' }));
        expect(tbody().queryByText('Global Equity Index Fund Class A')).not.toBeInTheDocument();

        await user.selectOptions(screen.getByLabelText('Currency'), 'USD');
        expect(await screen.findByText('No rows match the current filters.')).toBeInTheDocument();
        expect(footerText()).toBe(initialFooter);

        // Cash/closed toggles hide when grouped by currency.
        await user.selectOptions(screen.getByLabelText('Group by'), 'currency');
        expect(screen.queryByRole('switch', { name: 'Hide cash' })).not.toBeInTheDocument();
      } finally {
        if (origClipboard) Object.defineProperty(navigator, 'clipboard', origClipboard);
        else delete (navigator as { clipboard?: unknown }).clipboard;
      }
    });

    it('calls api.market.sync once with all gapped asset IDs when clicking Re-sync all', async () => {
      const user = userEvent.setup();
      let emitComplete!: () => void;
      let hasGaps = true;
      const { api } = renderPage((deps) => {
        deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
        deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
        deps.api.activities.getAll.mockResolvedValue([
          makeActivity({
            accountId: 'a1',
            date: new Date(2025, 11, 31),
            activityType: 'BUY',
            assetId: 'GAP1',
            assetSymbol: 'G1',
            quantity: '10',
            unitPrice: '10',
            currency: 'SGD',
          }),
          makeActivity({
            accountId: 'a1',
            date: new Date(2025, 11, 31),
            activityType: 'BUY',
            assetId: 'GAP2',
            assetSymbol: 'G2',
            quantity: '10',
            unitPrice: '20',
            currency: 'SGD',
          }),
        ]);
        deps.api.quotes.getHistory.mockImplementation(async (id) =>
          hasGaps
            ? [makeQuote({ assetId: id, timestamp: '2025-12-31T00:00:00Z', close: 10, currency: 'SGD' })]
            : [
                makeQuote({ assetId: id, timestamp: '2025-12-31T00:00:00Z', close: 10, currency: 'SGD' }),
                ...Array.from({ length: 20 }, (_, i) => {
                  const d = new Date(2026, 0, 1 + i * 4);
                  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                  return makeQuote({ assetId: id, timestamp: `${iso}T00:00:00Z`, close: 10 + i * 0.1, currency: 'SGD' });
                }),
                makeQuote({ assetId: id, timestamp: '2026-03-20T00:00:00Z', close: 12, currency: 'SGD' }),
              ],
        );
        deps.api.events.portfolio.onUpdateComplete.mockImplementation(async (cb) => {
          emitComplete = () => cb({ event: 'complete', payload: undefined } as never);
          return () => {};
        });
        deps.api.market.sync.mockResolvedValue(undefined);
      });

      expect(await screen.findByText('Missing prices (2 holdings)')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Re-sync all' }));
      await waitFor(() => {
        expect(api.market.sync).toHaveBeenCalledTimes(1);
      });
      expect(api.market.sync).toHaveBeenCalledWith(['GAP1', 'GAP2'], true);
      expect(screen.getByRole('button', { name: 'Re-syncing…' })).toBeDisabled();

      // Lingering gaps after batch sync -> batch warning toast.
      emitComplete();
      await waitFor(() => {
        expect(api.toast.warning).toHaveBeenCalledWith(expect.stringContaining('2 of 2 holdings still have missing prices'));
      });

      // Second batch sync closes gaps -> batch success toast.
      hasGaps = false;
      await user.click(screen.getByRole('button', { name: 'Re-sync all' }));
      await waitFor(() => {
        expect(api.market.sync).toHaveBeenCalledTimes(2);
      });
      emitComplete();
      await waitFor(() => {
        expect(api.toast.success).toHaveBeenCalledWith('Prices updated for 2 holdings.');
      });
    });

    it('refreshes on passive onUpdateComplete when idle, ignores it while resync is in flight, and supports Year select and Refresh', async () => {
      const user = userEvent.setup();
      const completeListeners: Array<() => void> = [];
      const { api, queryClient } = renderPage((deps) => {
        deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
        deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
        deps.api.activities.getAll.mockResolvedValue([
          makeActivity({
            accountId: 'a1',
            date: new Date(2024, 5, 1),
            activityType: 'BUY',
            assetId: 'GAP',
            assetSymbol: 'GAPX',
            quantity: '10',
            unitPrice: '10',
            currency: 'SGD',
          }),
        ]);
        deps.api.quotes.getHistory.mockResolvedValue([
          makeQuote({ assetId: 'GAP', timestamp: '2025-12-31T00:00:00Z', close: 10, currency: 'SGD' }),
        ]);
        deps.api.events.portfolio.onUpdateComplete.mockImplementation(async (cb) => {
          const listener = () => cb({ event: 'complete', payload: undefined } as never);
          completeListeners.push(listener);
          return () => {};
        });
        deps.api.market.sync.mockResolvedValue(undefined);
      });

      expect(await screen.findByText('Missing prices (1 holding)')).toBeInTheDocument();
      expect(completeListeners).toHaveLength(1);
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      // 1. Passive event when idle invalidates portfolio-insights queries.
      completeListeners[0]();
      await waitFor(() => {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['portfolio-insights'] });
      });
      await waitFor(() => {
        expect(api.settings.get).toHaveBeenCalledTimes(2);
      });

      // 2. While resync is in flight, passive event is ignored.
      invalidateSpy.mockClear();
      await user.click(screen.getByRole('button', { name: 'Re-sync prices' }));
      await waitFor(() => {
        expect(api.market.sync).toHaveBeenCalledTimes(1);
      });
      expect(completeListeners).toHaveLength(2);
      completeListeners[0]();
      expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: ['portfolio-insights'] });

      // Completing resync invalidates attribution cache (not via passive listener).
      completeListeners[1]();
      await waitFor(() => {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['portfolio-insights', 'attribution'] });
      });
      expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: ['portfolio-insights'] });

      // 3. Manual Refresh invalidates portfolio-insights.
      invalidateSpy.mockClear();
      await user.click(screen.getByRole('button', { name: 'Refresh' }));
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['portfolio-insights'] });

      // 4. Year Select picks a complete prior calendar year.
      await user.selectOptions(screen.getByLabelText('Year'), 'YEAR:2025');
      expect(await screen.findByText('Close of 2024-12-31 → 2025-12-31')).toBeInTheDocument();
      expect(api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"period":"YEAR:2025"'));
    });
  });

  describe('Plan 4 holdings-mode snapshots', () => {
    it('leaves includeHoldingsAccounts unchecked by default, skips snapshots.getAll, and shows holdings tracking exclusion note', async () => {
      const { api } = renderPage(seedStandardPortfolio);
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();

      const toggle = screen.getByRole('switch', { name: 'Include holdings-mode accounts (approx.)' });
      expect(toggle).not.toBeChecked();
      expect(api.snapshots.getAll).not.toHaveBeenCalled();

      const dataNotes = screen.getByText('Data notes').parentElement!;
      expect(within(dataNotes).getByText(/Old Snapshot.*holdings tracking/)).toBeInTheDocument();
    });

    it('persists includeHoldingsAccounts when toggled, fetches snapshots, classifies snapshot-only asset metadata, and displays approximate notice', async () => {
      const user = userEvent.setup();
      const { api } = renderPage((deps) => {
        seedStandardPortfolio(deps);
        deps.api.snapshots.getAll.mockResolvedValue([
          {
            id: 's-1',
            snapshotDate: '2025-12-31',
            source: 'MANUAL',
            positionCount: 1,
            cashCurrencyCount: 0,
          } satisfies SnapshotInfo,
        ]);
        deps.api.snapshots.getByDate.mockResolvedValue([
          {
            id: 'h-snap',
            holdingType: 'security',
            accountId: 'a2',
            quantity: 10,
            localCurrency: 'SGD',
            baseCurrency: 'SGD',
            marketValue: { local: 1000, base: 1000 },
            instrument: {
              id: 'SNAP_ETF',
              symbol: 'ES3',
              name: 'STI ETF',
              currency: 'SGD',
              quoteMode: 'MARKET',
            },
          } as Holding,
        ]);
        deps.api.assets.getProfile.mockImplementation(async (id) =>
          id === 'SNAP_ETF' ? makeAsset({ id, instrumentType: 'ETF', kind: 'INVESTMENT' }) : makeAsset({ id, instrumentType: 'EQUITY' }),
        );
        deps.api.quotes.getHistory.mockImplementation(async (id) => {
          if (id === 'SNAP_ETF') {
            return [
              makeQuote({ assetId: 'SNAP_ETF', timestamp: '2025-12-31T00:00:00Z', close: 100, currency: 'SGD' }),
              makeQuote({ assetId: 'SNAP_ETF', timestamp: '2026-03-20T00:00:00Z', close: 105, currency: 'SGD' }),
            ];
          }
          if (id === 'LOCAL') {
            return [
              makeQuote({ assetId: 'LOCAL', timestamp: '2025-12-31T00:00:00Z', close: 40, currency: 'SGD' }),
              makeQuote({ assetId: 'LOCAL', timestamp: '2026-03-20T00:00:00Z', close: 45, currency: 'SGD' }),
            ];
          }
          return [
            makeQuote({ assetId: 'LONG', timestamp: '2025-12-31T00:00:00Z', close: 100, currency: 'USD' }),
            makeQuote({ assetId: 'LONG', timestamp: '2026-03-20T00:00:00Z', close: 110, currency: 'USD' }),
          ];
        });
      });

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(api.snapshots.getAll).not.toHaveBeenCalled();

      const toggle = screen.getByRole('switch', { name: 'Include holdings-mode accounts (approx.)' });
      await user.click(toggle);

      await waitFor(() => {
        expect(api.snapshots.getAll).toHaveBeenCalledWith('a2', undefined, '2026-03-20');
      });
      expect(toggle).toBeChecked();
      expect(api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"includeHoldingsAccounts":true'));

      const approxAlert = await screen.findByText(/changes between snapshots are treated as close-price flows/i);
      const alertBox = approxAlert.closest('[role="alert"]')!;
      expect(alertBox).toHaveTextContent('Old Snapshot');
      expect(alertBox).toHaveTextContent(/income and intra-period trades are approximate/i);
      expect(screen.queryByText(/holdings tracking/)).not.toBeInTheDocument();

      // Snapshot holding is included in table and classified via data.assetMeta when grouped by Asset type.
      expect(within(screen.getByRole('table')).getByText('ES3')).toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText('Group by'), 'assetType');
      expect(await within(screen.getByRole('table')).findByText('ETF')).toBeInTheDocument();
    });

    it('hides includeHoldingsAccounts toggle when no HOLDINGS-mode account exists', async () => {
      renderPage((deps) => {
        seedStandardPortfolio(deps);
        deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1', name: 'Main Brokerage', trackingMode: 'TRANSACTIONS' })]);
      });

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: 'Include holdings-mode accounts (approx.)' })).not.toBeInTheDocument();
    });

    it('shows only the no-snapshots notice for a zero-snapshot HOLDINGS account when opted in', async () => {
      const user = userEvent.setup();
      renderPage((deps) => {
        seedStandardPortfolio(deps);
        deps.api.snapshots.getAll.mockResolvedValue([]);
      });

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      await user.click(screen.getByRole('switch', { name: 'Include holdings-mode accounts (approx.)' }));

      const dataNotes = (await screen.findByText('Data notes')).closest<HTMLElement>('[role="alert"]')!;
      await waitFor(() => {
        expect(within(dataNotes).getByText(/Old Snapshot.*has no snapshots on or before 2026-03-20/i)).toBeInTheDocument();
      });
      expect(within(dataNotes).queryByText(/no trade history/i)).not.toBeInTheDocument();
    });
  });

  describe('final review fixes', () => {
    it('does not reopen HoldingDrawer when switching period away and back', async () => {
      const user = userEvent.setup();
      renderPage(seedStandardPortfolio);

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      await user.click(within(rowOf('D05')).getByRole('button', { name: 'D05' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      await user.click(within(rowOf('D05')).getByRole('button', { name: 'D05' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      // Switch period away and close/clear; switching back must not reopen the drawer.
      await user.click(screen.getByRole('radio', { name: '1M' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await user.click(screen.getByRole('radio', { name: 'YTD' }));
      expect(await screen.findByText('Close of 2025-12-31 → 2026-03-20')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('renders offsetting cash grossIncome and feesAndTaxes instead of N/A dash', async () => {
      vi.mocked(attributeModule.attribute).mockReturnValueOnce(
        fakeResult([
          fakeLine({
            id: 'USD',
            kind: 'cash',
            currency: 'USD',
            income: ZERO,
            grossIncome: D(10),
            feesAndTaxes: D(-10),
            incomePp: ZERO,
          }),
        ]),
      );
      renderPage(seedStandardPortfolio);

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      const incomeCell = cellsOf(rowOf('Cash USD'))[INCOME];
      expect(incomeCell).not.toHaveTextContent('–');
      expect(within(incomeCell).queryByText('Not applicable')).not.toBeInTheDocument();
      const tooltip = within(incomeCell).getByRole('tooltip');
      expect(tooltip).toHaveTextContent('Gross income');
      expect(tooltip).toHaveTextContent('+10.00');
      expect(tooltip).toHaveTextContent('Fees & taxes');
      expect(tooltip).toHaveTextContent('-10.00');
    });

    it('skips success toast when Export CSV save dialog is cancelled', async () => {
      const user = userEvent.setup();
      const { api } = renderPage((deps) => {
        seedStandardPortfolio(deps);
        deps.api.files.openSaveDialog.mockResolvedValue(false);
      });

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Export CSV' }));
      await waitFor(() => expect(api.files.openSaveDialog).toHaveBeenCalledTimes(1));
      expect(api.toast.success).not.toHaveBeenCalled();
    });

    it('triggers api.market.sync when clicking Re-sync prices inside HoldingDrawer', async () => {
      const user = userEvent.setup();
      let emitComplete!: () => void;
      const { api } = renderPage((deps) => {
        deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
        deps.api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' })]);
        deps.api.activities.getAll.mockResolvedValue([
          makeActivity({
            accountId: 'a1',
            date: new Date(2025, 11, 31),
            activityType: 'BUY',
            assetId: 'GAP',
            assetSymbol: 'GAPX',
            quantity: '10',
            unitPrice: '10',
            currency: 'SGD',
          }),
        ]);
        deps.api.quotes.getHistory.mockResolvedValue([
          makeQuote({ assetId: 'GAP', timestamp: '2025-12-31T00:00:00Z', close: 10, currency: 'SGD' }),
        ]);
        deps.api.events.portfolio.onUpdateComplete.mockImplementation(async (cb) => {
          emitComplete = () => cb({ event: 'complete', payload: undefined } as never);
          return () => {};
        });
        deps.api.market.sync.mockResolvedValue(undefined);
      });

      expect(await screen.findByText('Missing prices (1 holding)')).toBeInTheDocument();
      await user.click(within(rowOf('GAPX')).getByRole('button', { name: 'GAPX' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Re-sync prices' }));
      await waitFor(() => expect(api.market.sync).toHaveBeenCalledWith(['GAP'], true));
      emitComplete();
      await waitFor(() => expect(api.toast.warning).toHaveBeenCalledWith(expect.stringContaining('still no prices')));
    });
  });

  describe('Risk view integration', () => {
    function seedRiskPortfolio(deps: ReturnType<typeof makeAddonContext>) {
      const mainAcct = makeAccount({ id: 'a1', name: 'Main Brokerage', trackingMode: 'TRANSACTIONS' });
      deps.api.settings.get.mockResolvedValue(makeSettings({ baseCurrency: 'SGD' }));
      deps.api.accounts.getAll.mockResolvedValue([mainAcct]);
      deps.api.activities.getAll.mockResolvedValue([
        makeActivity({
          accountId: 'a1',
          date: new Date(2025, 11, 31),
          activityType: 'BUY',
          assetId: 'LOCAL',
          assetSymbol: 'D05',
          assetName: 'DBS Group',
          quantity: '100',
          unitPrice: '40',
          currency: 'SGD',
        }),
        makeActivity({
          accountId: 'a1',
          date: new Date(2025, 11, 31),
          activityType: 'BUY',
          assetId: 'FX',
          assetSymbol: 'VOO',
          assetName: 'Vanguard S&P 500',
          quantity: '10',
          unitPrice: '400',
          currency: 'USD',
          accountCurrency: 'SGD',
          fxRate: '1.3',
        }),
      ]);
      deps.api.assets.getProfile.mockImplementation(async (id) => makeAsset({ id, instrumentType: id === 'LOCAL' ? 'EQUITY' : 'ETF' }));
      const dates = Array.from({ length: 12 }, (_, i) => {
        const d = new Date(2026, 0, 1 + i);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      });
      deps.api.quotes.getHistory.mockImplementation(async (id) =>
        dates.map((day, idx) =>
          makeQuote({
            assetId: id,
            timestamp: `${day}T00:00:00Z`,
            close: id === 'LOCAL' ? 40 + (idx % 2 === 0 ? idx * 0.5 : -idx * 0.3) : 400 + (idx % 3 === 0 ? -idx * 4 : idx * 3),
            currency: id === 'LOCAL' ? 'SGD' : 'USD',
          }),
        ),
      );
      deps.api.exchangeRates.getRatesForDates.mockImplementation(async (pairs) =>
        pairs.map((p, idx) => ({ ...p, rate: 1.3 + (idx % 2 === 0 ? 0.01 : -0.01), error: null })),
      );
      deps.api.performance.calculateSummary.mockResolvedValue({ returns: { twr: 0.04 } } as never);
    }

    it('switches between Attribution and Risk views and persists viewMode in ui.prefs', async () => {
      const user = userEvent.setup();
      const { api } = renderPage(seedRiskPortfolio);

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Attribution' })).toHaveAttribute('aria-checked', 'true');

      await user.click(screen.getByRole('radio', { name: 'Risk' }));
      expect(await screen.findByRole('heading', { name: 'Risk breakdown' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Underwater drawdown' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Risk contribution' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Correlation matrix' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Holdings (SGD)' })).not.toBeInTheDocument();
      expect(api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"viewMode":"risk"'));

      await user.click(screen.getByRole('radio', { name: 'Attribution' }));
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Risk breakdown' })).not.toBeInTheDocument();
      expect(api.storage.set).toHaveBeenLastCalledWith('ui.prefs', expect.stringContaining('"viewMode":"attribution"'));
    });

    it('defaults to Attribution view when viewMode is missing or invalid in saved prefs', async () => {
      const missing = renderPage((deps) => {
        seedRiskPortfolio(deps);
        deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'YTD', groupBy: 'holding' }));
      });
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Attribution' })).toHaveAttribute('aria-checked', 'true');
      missing.unmount();

      const invalid = renderPage((deps) => {
        seedRiskPortfolio(deps);
        deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'YTD', viewMode: 'bogus' }));
      });
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Attribution' })).toHaveAttribute('aria-checked', 'true');
      expect(invalid.api.logger.warn).not.toHaveBeenCalled();
      invalid.unmount();
    });

    it('clears HoldingDrawer selection when switching to Risk view and updates risk breakdown when Group by changes', async () => {
      const user = userEvent.setup();
      renderPage(seedRiskPortfolio);

      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      await user.click(within(rowOf('D05')).getByRole('button', { name: 'D05' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();

      await user.click(screen.getByRole('radio', { name: 'Risk' }));
      expect(await screen.findByRole('heading', { name: 'Risk breakdown' })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      // Grouping by currency updates the first column header and rows inside Risk breakdown
      await user.selectOptions(screen.getByLabelText('Group by'), 'currency');
      const breakdownCard = screen.getByRole('heading', { name: 'Risk breakdown' }).closest('div')!.parentElement!;
      const table = within(breakdownCard).getByRole('table');
      expect(await within(table).findByRole('columnheader', { name: 'Currency' })).toBeInTheDocument();
      expect(within(table.querySelector('tbody')!).getByText('SGD')).toBeInTheDocument();
      expect(within(table.querySelector('tbody')!).getByText('USD')).toBeInTheDocument();

      // Switching back to Attribution does not reopen the previously selected HoldingDrawer
      await user.selectOptions(screen.getByLabelText('Group by'), 'holding');
      await user.click(screen.getByRole('radio', { name: 'Attribution' }));
      expect(await screen.findByRole('heading', { name: 'Holdings (SGD)' })).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('renders Risk view cleanly with no monetary masks or leaks when balances are hidden', async () => {
      setMockBalanceHidden(true);
      renderPage((deps) => {
        seedRiskPortfolio(deps);
        deps.api.storage.get.mockResolvedValue(JSON.stringify({ period: 'YTD', viewMode: 'risk' }));
      });

      expect(await screen.findByRole('heading', { name: 'Risk breakdown' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Underwater drawdown' })).toBeInTheDocument();
      expect(screen.queryByText('••••')).not.toBeInTheDocument();
      // Ensure raw base-currency monetary symbols or totals are not shown in Risk view
      const pageText = document.body.textContent ?? '';
      expect(pageText).not.toMatch(/SGD\s*\d|\$\s*\d/);
    });
  });
});
