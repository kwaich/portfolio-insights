# Portfolio Insights

A [Wealthfolio](https://wealthfolio.app) addon that breaks each holding's return into price, currency (FX) and income effects, and shows how much each holding contributed to the portfolio's return.

## Development

```bash
# Install dependencies
pnpm install

# Start development server
pnpm run dev:server
# Run unit tests (vitest), lint, the type checker and the format check
pnpm test
pnpm test:coverage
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

- **FX attribution:** each holding's gain is split, day by day, into a price effect, an FX effect and income (dividends and interest, converted at the payment-date rate). Holdings in your base currency have no FX effect. Foreign cash balances get an FX-only line.
- **Contribution analysis:** each holding's gain is shown in percentage points of average daily portfolio value, and the contributions add up to the portfolio total. That total ("simple return on average capital") is shown next to Wealthfolio's own TWR. When average portfolio value is zero or negative, contributions cannot be computed (shown as `–` with an explanation and the chart omitted) instead of inverting signs.
- **Reconciliation checks:** price + FX + income is checked against start value, end value and net flows for every holding and for the total. Any mismatch is shown on the page.
- **Data handling:** cash, splits, fees, reinvested income (`DRIP`, `DIVIDEND_IN_KIND`, `STAKING_REWARD`), return of capital, option expiry/exercise/assignment, negative-proceeds sells, external credits, credit-card interest, and security transfer fees follow Wealthfolio's own engine, with deterministic same-day activity ordering and timezone-aware calendar dates (`settings.timezone`). A foreign-currency trade with a finite positive FX rate settles in the account's currency. Splits are detected whether or not the stored prices were already split-adjusted. Quote fetches and profile warnings are skipped for holdings closed before the selected period. Missing prices are forward-filled over weekends and holidays. Gaps longer than 5 days on days the holding was actually held are flagged, with a **Re-sync prices** button that asks Wealthfolio to re-download that holding's price history. Holdings sold during the period still show their realised gain. Money maths uses `decimal.js`.
- **Page:** period selector (1M, 3M, YTD, 1Y, since inception, custom), account filter, a summary card with a `Price` / `FX` / `Income` breakdown strip, a sortable table with a sticky `Holding` column and totals row (income, price and FX effects also shown as %, rounded zeros muted, structurally non-applicable zero cells shown as `–`, uncomputable contributions pinned to the bottom), accessible return and foreign-currency FX move tooltips, a dark-mode-aware stacked bar chart of contributions (`Price`, `FX`, `Income` legend order with tight X-axis ticks), automatic date refresh on window focus/visibility, and a sandbox-safe error boundary. The last period and account you chose are remembered.
- **Permissions:** read access to accounts, settings (base currency and timezone), activities, asset profiles (option contract multipliers), quote history, historical exchange rates and performance. Market-data sync and portfolio-update events are used only by the Re-sync prices button. No network access: the addon never contacts the internet itself.

Known limits: accounts that track holdings without transactions are excluded, because they have no trade history. FX rate gaps can't be detected, because Wealthfolio fills them in silently.

## Screenshots

<img width="1440" height="1590" alt="Portfolio Insights preview showing FX attribution summary, contribution stacked bar chart, and holdings table with sample data" src="docs/screenshot.png" />

## License

MIT
