# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A [Wealthfolio](https://wealthfolio.app) addon (SDK 3.9) with one page and two report views (`Attribution` and `Risk`): per-holding FX attribution (price / FX / income effects), contribution analysis (pp of average capital), multi-view rollups, cumulative time-series charting, holding drill-down, CSV export, opt-in approximate attribution for `HOLDINGS`-mode accounts, and risk analytics (Euler volatility attribution, correlation matrix, underwater drawdown, VaR/CVaR). It builds to a single ES module (`dist/addon.js`) that the Wealthfolio host loads into a sandbox.

## Commands

```bash
pnpm install
pnpm build                        # vite build → dist/addon.js
pnpm dev                          # vite build --watch
pnpm dev:server                   # wealthfolio-addon dev (hot-reload into a running Wealthfolio)
pnpm type-check                   # tsc --noEmit
pnpm lint                         # eslint . (flat config: eslint.config.js)
pnpm lint:fix                     # eslint . --fix
pnpm test                         # vitest run (src/**/*.test.{ts,tsx})
pnpm test:watch                   # vitest (watch mode)
pnpm test:coverage                # vitest run --coverage (V8 thresholds enforced)
pnpm test:e2e                     # playwright test (mocked-SDK E2E reusing .agents/skills/update-screenshot/preview/)
pnpm format                       # prettier --write . (CI runs pnpm format:check)
pnpm bundle                       # clean + build + zip dist/<name>-<version>.zip for distribution
pnpm verify:bundle                # verify bundle externals, archive contents, and clean assets/
```

## Architecture

- **Entry point:** `src/addon.tsx` default-exports an `AddonEnableFunction`. The host calls it with an `AddonContext` (`ctx`) that exposes `ctx.api`, `ctx.router`, `ctx.assets`, `ctx.onDisable`, etc.
- **Host owns React.** The host mounts the route component itself (`createElement(Component, { location })`) without passing `ctx`, so `enable` stashes `ctx` in a module-level `addonCtx` and the route wrapper reads it. Never call `createRoot` yourself.
- **Data fetching:** wrap pages in `QueryClientProvider` using `ctx.api.query.getClient()` — the addon's isolated React Query cache, with invalidations bridged to the host.
- **Routing/navigation is declared in `manifest.json`** (`contributes.routes` / `contributes.links.sidebar`), so the sidebar renders without booting the addon. The `id` passed to `ctx.router.add` must match `contributes.routes[].id`; path is `/addons/<addon id>`.
- **Host-provided dependencies:** React, react-dom, `@wealthfolio/addon-sdk`, `@wealthfolio/ui` (incl. `/chart`), `@tanstack/react-query`, `date-fns`, `lucide-react`, `recharts` are supplied by the host at runtime. They must stay in three places in sync: `peerDependencies` in `package.json`, `hostDependencies` in `manifest.json`, and the `hostProvidedDependencies` externals list in `vite.config.ts`. Adding a new SDK subpath import requires adding it to the Vite externals list. Any other dependency gets bundled into `addon.js`.
- **UI:** use components from `@wealthfolio/ui` and Tailwind classes. The addon ships no CSS; classes are styled by the host's stylesheet.
- **Permissions:** declared in `manifest.json` (`accounts.getAll`, `settings.get`, `activities.getAll`, `assets.getProfile`, `snapshots.getAll`, `snapshots.getByDate`, `quotes.getHistory`, `currency.getRatesForDates`, `performance.calculateSummary`, `market-data.sync`, `events.onUpdateComplete`/`onUpdateError`, `files.openSaveDialog`). Calling any other host API needs a new entry. The SDK's `dist/src/permissions.d.ts` / `PERMISSION_CATEGORIES` is the authority: only `ui, query, toast, logger, storage` are baseline (the online docs disagree).
- **Storage:** `ctx.api.storage` (key `ui.prefs`) holds UI preferences only (`viewMode`, `period`, `accountIds` with legacy `accountId` migration, `from`, `to`, `groupBy`, `chartView`, `includeHoldingsAccounts`). Never store financial data there. `localStorage` is unavailable in the sandbox.

## Code layout

- `src/lib/attribution/` is a pure TypeScript engine with no SDK imports; all money maths uses `decimal.js` (bundled). `attribute.ts` is the engine (daily effects, cumulative daily series, average weights, standalone returns, `grossIncome`/`feesAndTaxes`), `series.ts` does daily forward-fill and gap detection (>5 days), `rollup.ts` aggregates lines by `holding`, `currency`, `account`, `accountGroup`, or `assetType` (attaching required `daily: DailyPoint[]` on every `RollupRow`), `risk.ts` computes Euler volatility attribution, symmetric Pearson correlation matrix, underwater drawdown curve with recovery/duration stats, and historical 95% daily VaR/CVaR (`ANNUALIZATION_DAYS = 365`, `MIN_RISK_DAYS = 5`, `MIN_VAR_DAYS = 20`, exact-equality fast path in `centerSeries` to prevent IEEE-754 noise on constant non-zero returns, leading zero-value days advancing `peakDate`, and wipeout clamping at `0`/`−100%`), `snapshots.ts` converts periodic `HOLDINGS`-mode snapshots into synthetic `TRANSFER_IN`/`TRANSFER_OUT` flows, and `types.ts` holds the input/output shapes.
- `src/lib/load.ts` maps SDK data (activities, snapshots, quote history, `getRatesForDates`) onto engine input and fetches Wealthfolio's performance summary (`PerformanceMetricsSummary`). `loadBase` (cached across period changes) reads each active asset's profile (excluding `HOLDINGS` and non-`POSTED` rows) with bounded concurrency (`IPC_CONCURRENCY = 8`), guarding missing/`undefined` profiles into `profileErrors` keyed by `assetId`. `loadAttributionInput` uses `activeAssetIds` to skip quotes for positions fully closed before `start`, filters/sorts quotes ascending before choosing `currency`, skips empty post-filter quote entries, and shares `createFxRateFetcher` to cache FX rates across periods while guarding against mid-flight invalidations. When `includeHoldingsAccounts` is `true`, it fetches `snapshots.getAll` / `snapshots.getByDate`, synthesizes snapshot flows, fetches profiles/names/quotes/FX for snapshot-only assets into merged `assetMeta`/`multipliers` without mutating `base`, and records `approximateAccounts` (or excludes zero-snapshot accounts with a warning); synthetic snapshot flows do not emit `SPLIT` activities, so stock splits across snapshot dates may be approximate. `loadPerformance` normalizes numeric metrics via `toFiniteNumber()` and supports both Wealthfolio `3.14+` nested `returns` views (`twr.{period,annualized,unavailableReason}`, `moneyWeighted.{period,annualized}`, `returnOnCost.period`) and `3.9–3.13` flat fields (`twr`, `annualizedTwr`, `irr`, `annualizedIrr`). Several accounts are passed as `filter: { type: 'accounts', accountIds }`, which the bridge forwards but the SDK type omits; `TOTAL` is a dead legacy id.
- `src/lib/load.ts` also has `resyncPrices` (accepting single or batch `string | string[]`, waiting for `portfolio:update-complete` with `AbortSignal`, listener leak protection, and timeout/abort guards) and `subscribePortfolioUpdates` (passive listener for host portfolio updates suppressed while our own resync is active).
- `src/lib/period.ts` turns a period choice (`1M`, `3M`, `6M`, `YTD`, `1Y`, `5Y`, `YEAR:YYYY`, `ALL`, `CUSTOM`) into an engine range and computes `availableYears`; `start` is the opening valuation date (the day before the first counted day).
- `src/lib/format.ts` holds shared number/currency formatting (`fmtPct` with finite guard, `fmtUnsignedPct` for weights/volatility), rounding-dust normalization (`displayNum`), tone helpers, `niceAxis`, and memoized FX move helpers (`buildFxMoveMap`, `fxMoveLabel`).
- `src/lib/export-csv.ts` formats RFC-4180 CSV (`buildAttributionCsv`) and saves via `ctx.api.files.openSaveDialog` with clipboard fallback (`saveAttributionCsv`).
- `src/components/attribution/` contains modular UI components: `summary-card.tsx` (includes `twrUnavailableReason` and mixed-scope `ROI`), `contribution-chart.tsx` (`interval={0}`, `ResizeObserver` responsive Y-axis, `isAnimationActive={false}`), `cumulative-chart.tsx` (`isAnimationActive={false}`), `holding-drawer.tsx`, `account-filter.tsx`, `table-toolbar.tsx`, plus the Risk view components: `risk-view.tsx` (insufficient-data alert, sortable 6-column `Risk breakdown` table with footer totals), `risk-summary-card.tsx` (`clampZero`-guarded current drawdown suffix, diversification ratio & % volatility reduction, VaR/CVaR), `drawdown-chart.tsx` (underwater area chart pinned at `0%`), `risk-contribution-chart.tsx` (diverging `Risk share (%)` / `Vol (pp)` bars with `Avg weight (%)` dot marker), and `correlation-matrix.tsx` (top 12 theme-safe opacity-overlay heatmap with no `color-mix()`, `bg-card` sticky headers, and `aria-label` tooltip buttons).
- `src/pages/attribution-page.tsx` is the main UI page: `Attribution` / `Risk` report toggle (default `'attribution'`), horizontally scrollable period bar, year/account/group-by/holdings-mode controls, attribution summary/charts/table/drawer or `RiskView`, CSV export, balance privacy masking (`useBalancePrivacy`), approximate snapshot caveat alert, and reconciliation/data-gap alerts.
- `src/test/mocks/wealthfolio-ui.tsx` aligns `AnimatedToggleGroup` (`role="group"` + `aria-pressed`) and `CardTitle` (`<div data-slot="card-title">`) with real `@wealthfolio/ui` DOM output.
- `e2e/portfolio-insights.spec.ts` (configured by `playwright.config.ts`) runs mocked-SDK Playwright E2E tests covering both `Attribution` and `Risk` views, reusing `.agents/skills/update-screenshot/preview/` (which emits Wealthfolio `3.14` nested `returns`, supports `?scenario=nan-twr`, and records `openSaveDialog` saves on `window.__savedCsv`).
- `docs/roadmap.md` tracks unimplemented Wealthfolio-gap report ideas, deferred Risk view polish, and SDK limits.

## Engine conventions (keep consistent; the tests depend on them)

- Daily per line: price = q(t-1)·ΔP·X(t), fx = q(t-1)·P(t-1)·ΔX. Trades change q from t+1. The difference between a trade's cash value and its value at that day's close (execution price, fees) goes into the price effect.
- Same-day ordering mirrors Wealthfolio's `same_instant_rank` (`normalize.rs`): `(date, timestamp, rank, createdAt, id)`, with ranks `SPLIT` (0) → openings/inflows (1) → mid-lifecycle adjustments / `RETURN_OF_CAPITAL` (2) → outflows/sells/fees/taxes (3) → option closures (4).
- Splits mirror Wealthfolio (`portfolio-engine/src/resolve.rs`): the ratio comes from `amount`, falling back to `quantity`; rows for one asset within a day of each other count as one split. Quantities are in post-split units. `splitAdjusted()` detects quotes the provider didn't adjust (the close before the split is nearer ratio × the close after it than to that close) and divides the earlier closes by the ratio.
- Average capital = mean start-of-day portfolio value, cash included. Contribution = gain / average capital, and standalone return / average weight follow the same guard (`null` when denominator ≤ 0 so negative/short capital never inverts signs).
- Cash booking mirrors Wealthfolio's engine (`crates/portfolio-engine/src/compile.rs`): `amount` is the final cash (fees/taxes included); a BUY/SELL with a finite positive `fxRate` in a currency other than `accountCurrency` settles in the account currency at amount × fxRate. A `SELL` whose charges exceed gross proceeds (signed negative `amount`, or magnitude matching `quantity × unitPrice × multiplier − fee − tax` within one currency minor unit / 1e-8 relative) books as a cash outflow. Everything else settles in the activity currency.
- Fallback `tradePrices` are only recorded when `unitPrice > 0` (or derived reinvested cost > 0) and `activity.currency === asset.currency`, and empty quote entries are ignored so minor-unit quote currencies (e.g. `GBp`) never distort trade-currency (`GBP`) fallbacks.
- Activity calendar days use `settings.timezone` (matching Wealthfolio's `local_date`), preserving date-only `YYYY-MM-DD` strings without UTC shift and falling back to local time if `settings.timezone` is unset or invalid.
- Option and other contract quantities are scaled by the asset's contract multiplier (read from the asset profile like Wealthfolio: `metadata.option.multiplier`, else `metadata.contractMultiplier`, else 100 for options, 1 otherwise); quotes and unit prices stay per unit. `ADJUSTMENT` with `OPTION_EXPIRY` / `OPTION_EXPIRE`, or zero-cash `OPTION_EXERCISE` / `OPTION_ASSIGNMENT`, closes the position at zero; non-zero cash `OPTION_EXERCISE` / `OPTION_ASSIGNMENT` settles as a cash-settled option closure.
- Reinvested income (`DIVIDEND` + `DRIP` / `DIVIDEND_IN_KIND`, `INTEREST` + `STAKING_REWARD`) is retained on the holding (adds shares and income, cash-neutral). `DIVIDEND` / `ADJUSTMENT` + `RETURN_OF_CAPITAL` (and `ADJUSTMENT` + `NOTIONAL_DISTRIBUTION`) return capital (`netFlows -= net`, offsetting the ex-distribution drop in price effect, zero income). `CONVERSION_OUT` / `CONVERSION_IN` book quantity/cash conversions without realizing spurious income. `CREDIT` with `metadata.flow.is_external === true` (or `subtype === 'BONUS'` when unmarked) is an external cash deposit rather than income. `INTEREST` on `CREDIT_CARD` accounts counts as negative income. Security transfers with `fee > 0` book the fee as negative income on the asset paid from cash. Transfers remain marked `external: true` (matching same-day legs cancel in `externalFlows`, while single-account views, excluded `HOLDINGS` counterparties, and multi-day settlements need `external: true` because `ActivityDetails` omits `sourceGroupId`).
- Activity types/subtypes the engine still doesn't handle fall to `default:` and produce an "Ignored N X activities" warning. Check `crates/portfolio-engine/src/compile.rs` when a position looks stuck.
- Cash is a line per currency (FX-only). Dividends are income on the holding plus an internal flow into cash (`grossIncome` and `feesAndTaxes` tracked separately alongside net `income`). Standalone FEE/TAX count as negative income.
- Holdings-mode snapshots (`snapshots.ts`): when opted in, `synthesizeSnapshotActivities` diffs consecutive snapshots (including the latest snapshot on or before `start` as opening state) into synthetic `TRANSFER_IN` / `TRANSFER_OUT` activities valued at close price, returning `included: false` with a warning when no snapshot exists on or before `end`.
- Reconciliation: per line gain = end − start − flows + income paid out; total gain = end − start − external flows. Failures must be shown in the UI, never hidden.

## Sandbox constraints (from README)

- Build target is Chrome/Edge 107, Firefox 104, Safari 16 (matches Wealthfolio 3.9).
- Supported: packaged images, fonts, media, CSS, WebAssembly. Files under `assets/` and `dist/assets/` are indexed automatically — load them with `ctx.assets.getBlob(path)` / `ctx.assets.getUrl(path)` (blob URLs only live for the addon's lifetime; no manifest entry needed).
- **Not available:** workers/service workers, popups, direct network requests, remote CSS imports. Get data through `ctx.api`, not `fetch`.

## Versioning

Bump `version` in both `package.json` and `manifest.json` together, and update `CHANGELOG.md` (Keep a Changelog format).

Release: commit, add a lightweight tag `vX.Y.Z`, `git push origin main vX.Y.Z`, then `gh release create vX.Y.Z --notes-file <that version's CHANGELOG section>`. Publishing the release triggers `.github/workflows/release-bundle.yml`, which builds the zip and attaches it; don't upload it by hand.
