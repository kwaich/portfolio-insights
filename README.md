# Portfolio Insights

A [Wealthfolio](https://wealthfolio.app) addon that breaks each holding's return into price, currency (FX) and income effects, shows how much each holding contributed to portfolio return and volatility, and adds correlation and underwater drawdown analytics.

## Development

```bash
# Install dependencies
pnpm install

# Start development server
pnpm run dev:server
# Run unit tests (vitest), E2E tests (Playwright), lint, type check and format check
pnpm test
pnpm test:coverage
pnpm test:e2e
pnpm lint
pnpm run type-check
pnpm run format:check

# Interactive test watch mode
pnpm test:watch

# Build for production
pnpm run build

# Build and package addon
pnpm run bundle

# Verify bundle externals, archive contents, and clean assets/
pnpm run verify:bundle
```

Development requires Node.js `^22.22.2 || ^24.15.0 || >=26.0.0` (matching the test and build toolchain) and `pnpm@9.15.9`.

Wealthfolio 3.9 indexes private files below `assets/` and `dist/assets/` automatically. Use
`ctx.assets.getBlob(path)` or `ctx.assets.getUrl(path)` to load them in the sandbox; no manifest
asset list or permission is required. Blob URLs are valid only for the current addon lifetime.

The generated Vite config targets Chrome/Edge 107, Firefox 104, and Safari 16, matching Wealthfolio
3.9. The sandbox supports packaged images, fonts, media, CSS, and WebAssembly. Worker/service-worker
entry points, popups, direct network requests, and remote CSS imports are intentionally unavailable.

## Features

- **FX attribution:** each holding's gain is split, day by day, into a price effect, an FX effect and net income (dividends and interest minus fees and taxes, converted at the payment-date rate, with gross income vs. fees & taxes shown in tooltips). Holdings in your base currency have no FX effect. Foreign cash balances get an FX-only line.
- **Contribution analysis:** each holding's gain is shown in percentage points of average daily portfolio value, and the contributions add up to the portfolio total. That total ("simple return on average capital") is shown next to Wealthfolio's own TWR, IRR, annualized returns, volatility, and max drawdown (supporting Wealthfolio `3.14+` nested `returns` views as well as `3.9–3.13`, surfacing TWR's `unavailableReason` and `ROI` on mixed transaction/holdings scopes, and omitting signs on non-directional metrics like weights and volatility). When average portfolio value is zero or negative (for example, short/liability-dominated periods or missing cash deposits), percentage metrics cannot be computed (shown as `–` with an explanation while charts remain visible in base currency with `%` disabled) instead of inverting signs.
- **Reconciliation checks:** price + FX + income is checked against start value, end value and net flows for every holding and for the total. Any mismatch is shown on the page.
- **Data handling:** cash, splits, fees, reinvested income (`DRIP`, `DIVIDEND_IN_KIND`, `STAKING_REWARD`), return of capital, notional distributions, conversions (`CONVERSION_OUT` / `CONVERSION_IN`), option expiry, stock- and cash-settled option exercise/assignment, negative-proceeds sells, external credits, credit-card interest, and security transfer fees follow Wealthfolio's own engine, with deterministic same-day activity ordering and timezone-aware calendar dates (`settings.timezone`). A foreign-currency trade with a finite positive FX rate settles in the account's currency. Splits are detected whether or not the stored prices were already split-adjusted. Quote fetches and profile warnings are skipped for holdings closed before the selected period, and FX rates are cached across period changes. Missing prices are forward-filled over weekends and holidays. Gaps longer than 5 days on days the holding was actually held are flagged, with **Re-sync prices** / **Re-sync all** buttons that ask Wealthfolio to re-download price history. Holdings sold during the period still show their realised gain. Money maths uses `decimal.js`.
- **Holdings-mode accounts (opt-in):** accounts tracked via periodic snapshots (`HOLDINGS` mode) are excluded by default. When at least one `HOLDINGS`-mode account exists, an **Include holdings-mode accounts (approx.)** switch lets you opt in to approximate attribution by converting snapshot quantity changes into close-price transfers; an informational banner names included accounts and notes that intra-period trades and income are approximate.
- **Risk view:** switch from **Attribution** to **Risk** (persisted UI preference) to turn the existing flow-adjusted daily series into Euler volatility attribution (`Risk share`, `Vol contribution`, `Standalone vol`, and `Risk − weight` gap across all 5 `Group by` modes), a theme-safe pairwise Pearson correlation heatmap (top 12 active items by `|riskSharePct|`, `–` for zero-variance lines), an underwater drawdown curve with peak / trough / recovery dates and durations, diversification ratio & percent volatility reduction, and historical 95% daily VaR / CVaR (requiring 5 active days for volatility/correlations and 20 for VaR/CVaR). Uses zero new permissions, dependencies, or API calls, and displays only dimensionless percentages, ratios, and dates so balance privacy leaks nothing.
- **Page:** top **Attribution** / **Risk** report toggle, horizontally scrollable period selector (`1M`, `3M`, `6M`, `YTD`, `1Y`, `5Y`, `Since inception`, `Custom`, plus a complete prior-year dropdown), multi-account filter, `Group by` selector (`Holding`, `Currency`, `Account`, `Account group`, `Asset type`), manual **Refresh** button (plus automatic refresh on host portfolio updates and window focus/visibility), a summary card with a `Price` / `FX` / `Income` breakdown strip, a responsive chart card switching between **By holding** (top contributors + `Other`, net marker, `%` / currency toggle, compact mobile Y-axis) and **Over time** (daily cumulative curves), a sortable table with search, currency filter, `Hide cash` / `Hide closed` toggles, **Export CSV** / **Copy CSV** buttons, sticky `Holding` column, totals row, `Avg weight` and `Return` columns, `Closed` badges, click-to-open holding drill-down drawer, host balance privacy masking, and a sandbox-safe error boundary. Preferences are remembered across sessions.
- **Permissions:** read access to accounts, settings (base currency and timezone), activities, asset profiles (option contract multipliers and asset types), holdings snapshots (`snapshots.getAll`, `snapshots.getByDate`, used only when opt-in holdings-mode attribution is enabled), quote history, historical exchange rates and performance. Market-data sync and portfolio-update events are used by the Re-sync prices / Re-sync all buttons and automatic refresh. File save dialog (`files.openSaveDialog`) is used only when saving a CSV export. No network access: the addon never contacts the internet itself.

Known limits: accounts that track holdings without transactions (`HOLDINGS` mode) are excluded by default because they have no trade history; enabling **Include holdings-mode accounts (approx.)** approximates them from periodic snapshots (treating quantity changes between snapshots as close-price flows, so income and intra-period trades are approximate, stock splits across snapshot dates may be approximate because synthetic flows do not emit `SPLIT` activities, and accounts without snapshots on or before the period end stay excluded). FX rate gaps can't be detected, because Wealthfolio fills them in silently.

## Roadmap

See [docs/roadmap.md](docs/roadmap.md) for planned report ideas (fee/tax drag, withholding tax, FX exposure & sensitivity, sector/region/asset-class attribution, tax-loss harvesting, forward dividends), deferred Risk view polish, and current Wealthfolio addon SDK limits.

## Screenshots

### Attribution view

<img width="1440" height="1659" alt="Portfolio Insights preview showing FX attribution summary, contribution stacked bar chart with net markers, table toolbar, and holdings table with sample data" src="docs/screenshot.png" />

### Risk view

<img width="1440" height="2303" alt="Portfolio Insights Risk view showing volatility and drawdown summary, underwater drawdown chart, risk contribution bars with average weight markers, correlation matrix heatmap, and sortable risk breakdown table with sample data" src="docs/risk-view-screenshot.png" />

## License

MIT
