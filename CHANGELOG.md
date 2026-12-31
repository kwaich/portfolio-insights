# Changelog

All notable changes to the portfolio-insights addon will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.0] - 2026-12-31

### Added

- **Risk** report view (`Attribution` | `Risk` toggle persisted in `ui.prefs` as `viewMode`, defaulting to `'attribution'`) with zero new permissions, dependencies, or host API calls:
  - Pure risk engine (`src/lib/attribution/risk.ts`): Euler volatility attribution (`volContributionPp`, `riskSharePct`, `standaloneVolPct`, `riskMinusWeightPp`), diversification ratio and percent volatility reduction, symmetric pairwise Pearson correlation matrix, underwater drawdown curve with peak / trough / recovery dates and duration stats, and historical 95% daily VaR / CVaR (`ANNUALIZATION_DAYS = 365`, `MIN_RISK_DAYS = 5`, `MIN_VAR_DAYS = 20`)
  - Required `daily: DailyPoint[]` attached to every `RollupRow` in `src/lib/attribution/rollup.ts` so risk attribution works across all 5 `Group by` modes (`Holding`, `Currency`, `Account`, `Account group`, `Asset type`)
  - `RiskSummaryCard`, `DrawdownChart` (underwater area chart pinned at `0%`), `RiskContributionChart` (diverging `Risk share (%)` / `Vol (pp)` bars with `Avg weight (%)` dot marker; above 12 active rows collapses to Top 12 by magnitude or Top 6 / Bottom 6 when both sides have ≥6 rows), `CorrelationMatrix` (top 12 active items, theme-safe opacity overlay without `color-mix()`, `bg-card` sticky headers, inline `maxWidth: '6rem'` column headers, `aria-label` tooltip buttons, `–` for zero-variance lines), and `RiskView` with sortable 6-column `Risk breakdown` table (header `title` tooltips clarifying Euler decomposition and weight-scaled standalone vol) and footer totals
  - Dimensionless-only display in Risk view so balance privacy mode leaks no monetary amounts
  - Playwright E2E test covering the `Risk` view and `docs/risk-view-screenshot.png` preview image
  - `docs/roadmap.md` documenting unimplemented Wealthfolio-gap report ideas, deferred Risk view enhancements, and SDK limits

### Changed

- Updated `docs/screenshot.png` (`1440×1659`) and `README.md` screenshot dimensions to reflect the new `Attribution` | `Risk` toggle; synced Risk view Tailwind utility classes into `.agents/skills/update-screenshot/preview/styles.css`
- Aligned `src/test/mocks/wealthfolio-ui.tsx` (`AnimatedToggleGroup` `role="group"` + `aria-pressed`, `CardTitle` `<div data-slot="card-title">`) with real `@wealthfolio/ui` DOM output

### Fixed

- Added relative recovery tolerance (`RECOVERY_EPS = 1e-12`) in `computeRiskReport` so exact returns to a prior peak (e.g. `$100 → $95 → $100`) clear `underwaterStart` instead of staying stuck unrecovered due to IEEE-754 compounding noise
- Added exact-equality fast path in `centerSeries` to prevent IEEE-754 floating-point noise on constant non-zero daily returns
- Advanced `peakDate` on leading skipped zero-value days so pre-deposit days do not anchor drawdown peaks or inflate duration counts
- Guarded `diversificationRatio` with `sumStandaloneVolPct > 0` to match `diversificationBenefitPct`, guarded both `RiskSummaryCard` `Max drawdown` span and current-drawdown duration suffix with `clampZero` so sub-`0.005%` drawdowns render `0.00%` without dates/suffixes, and surfaced `longestUnderwaterDays` in the `Max drawdown` tooltip
- Clarified weight-scaled standalone volatility wording in `RiskSummaryCard` (`Weighted standalone sum`) and `RiskTable` column header `title` tooltips
- Replaced non-host Tailwind `max-w-24` class on `CorrelationMatrix` column headers with inline `style={{ maxWidth: '6rem' }}` (and removed the unused preview CSS rule)
- Aligned `RiskContributionChart` >12-row collapse with `ContributionChart`: splits Top 6 / Bottom 6 only when both positive and negative sets have ≥6 items, otherwise keeps Top 12 by magnitude with `Other (k)` between positives and negatives
- Scoped the existing `SummaryCard` `Risk` tooltip locator in `e2e/portfolio-insights.spec.ts` so it does not collide with the new `Report view` `Risk` toggle button

## [1.2.1] - 2026-12-30

### Added

- Mocked-SDK Playwright E2E test suite (`pnpm test:e2e`, `playwright.config.ts`, `e2e/portfolio-insights.spec.ts`) reusing the existing `.agents/skills/update-screenshot/preview/` harness and running in `.github/workflows/ci.yml`
- `SummaryCard` now displays `ROI` (return on cost) and surfaces Wealthfolio's `twr.unavailableReason` inside the `Wealthfolio TWR` tooltip when TWR is unavailable on mixed transaction/holdings scopes

### Changed

- `fmtUnsignedPct` (`signDisplay: 'auto'`) replaces signed percentage formatting for `Avg weight` (table & `HoldingDrawer`) and `Volatility` (`SummaryCard`) so non-directional metrics omit the leading `+`
- Tightened holdings table padding (`px-2.5`) and holding subtitle truncation (`max-w-[180px]` + inline `maxWidth`) so all 11 columns fit cleanly at `1280px` inside Wealthfolio's sidebar layout without clipping `Return`
- `ContributionChart` now adapts `<YAxis>` width via `ResizeObserver` (`100px` below `520px`, `190px` on desktop) and truncates labels cleanly on narrow screens; period toggle bar scrolls horizontally inside `max-w-full overflow-x-auto` on mobile (`390px`)

### Fixed

- Supported Wealthfolio `3.14+` nested `performance.calculateSummary().returns` view objects (`twr.{period,annualized}`, `moneyWeighted.{period,annualized}`, `returnOnCost.period`) while preserving fallback support for `3.9–3.13` flat fields — fixes `Wealthfolio TWR NaN%` and restores `IRR`/`Annualized TWR` in Wealthfolio `3.14+`
- Guarded `fmtPct`/`fmtUnsignedPct` with `Number.isFinite(n)` and normalized `calculateSummary` numeric fields via `toFiniteNumber()` so non-finite values always render `n/a` / `–`
- Added `interval={0}` on `ContributionChart`'s category `<YAxis>` so Recharts never auto-skips alternating holding labels
- Disabled Recharts series animation (`isAnimationActive={false}`) on `ContributionChart` (`Bar`/`Scatter`) and `CumulativeChart` (`Area`/`Line`) so net-contribution dots never detach from bars during resize or unit toggles and cumulative curves render immediately without mid-sweep clipping
- Guarded `loadBase` against `null`/`undefined` responses from `api.assets.getProfile(id)` by recording a `profileErrors` warning instead of throwing

## [1.2.0] - 2026-12-30

### Added

- Summary return breakdown strip showing `Price`, `FX`, and `Income` (amount in base currency and `%` contribution), toned by rounded display value, plus an Income tooltip splitting `Gross income` vs. `Fees & taxes`
- Accessible, keyboard-focusable FX move tooltips on foreign-currency holding and cash badges showing the period's exchange-rate move from the loaded `fxToBase` series
- Extended Wealthfolio activity parity: `CONVERSION_OUT`/`CONVERSION_IN` (cash and security conversions with fee handling), cash-settled `OPTION_EXERCISE`/`OPTION_ASSIGNMENT` (long/short/signed), `ADJUSTMENT` + `RETURN_OF_CAPITAL`/`NOTIONAL_DISTRIBUTION`, `LIABILITY_INTEREST_ACCRUAL`, and `LIABILITY_PRINCIPAL_PAYMENT`
- Cumulative daily attribution series (`daily`) and per-line `averageCapital`, `averageWeightPct`, `standaloneReturnPct`, `startPrice`, `endPrice`, and `closed` metrics in the attribution engine
- Full performance summary metrics alongside TWR (`IRR`, `annualizedTwr` / `annualizedIrr` on >365-day ranges, and `volatility` / `maxDrawdown` risk tooltip)
- `Group by` rollup views (`Holding`, `Currency`, `Account`, `Account group`, `Asset type`) reusing exact partitioned `attribute()` for account/group views
- Cumulative **Over time** attribution chart (`CumulativeChart`) with stacked `Price`/`FX`/`Income` areas, `Net gain` line, and `%`/base-currency toggle
- Holding drill-down drawer (`HoldingDrawer` `Sheet`) showing local price/FX moves, weight, standalone return, mini cumulative chart, period activities (with `SPLIT` ratios formatted without currency prefixes), and inline `Re-sync prices`
- Table toolbar (`TableToolbar`) with holding search, currency filter, `Hide cash` / `Hide closed` toggles, and RFC-4180 CSV export/copy (`files.openSaveDialog` permission with clipboard fallback and formula-injection neutralization)
- Expanded period presets (`6M`, `5Y`, and complete prior-year `YEAR:YYYY` dropdown via `availableYears`) and multi-account/account-group `AccountFilter` with collapsed archived accounts and `Holdings only` badges
- Batch **Re-sync all** action (`resyncPrices` accepting `string | string[]`), manual **Refresh** button, and passive `events.portfolio.onUpdateComplete` auto-refresh (suppressed while the addon's own re-sync is active)
- Read-only Wealthfolio balance privacy integration (`useBalancePrivacy`), masking monetary amounts as `••••` across Summary, table, charts, alerts, and drawer while keeping percentages readable and disabling CSV export/copy
- Opt-in approximate attribution for `HOLDINGS`-mode accounts via Wealthfolio periodic snapshots (`snapshots.getAll`, `snapshots.getByDate`), with an **Include holdings-mode accounts (approx.)** switch and informational caveat alert

### Changed

- Holdings table mutes rounded-zero cells (`text-muted-foreground`), renders `–` (with an `sr-only` "Not applicable" label) for structurally non-applicable zero components (Price/Income on cash lines, FX on base-currency lines), keeps the `Holding` column sticky on horizontal scroll, adds `Avg weight` and `Return` columns after `Contribution`, and shows `fullNames` subtitles and `Closed` badges
- Contribution chart (`ContributionChart`) filters out all-zero rows, caps large portfolios to Top 6 / Bottom 6 + aggregated `Other (k)` with a **Show all** toggle, adds a `Scatter` net marker dot and `Net total` tooltip row (filtering Recharts `type === 'none'` entries from `@wealthfolio/ui/chart` legend/tooltip), adds a `%`/base-currency toggle, keeps legend order `Price`, `FX`, `Income`, tightens row height to 26px, and fits X-axis domain/ticks tightly
- Summary card adapts its headline for single-currency portfolios (`Total return was …`), labels the opening valuation date as `Close of <start> → <end>` with an explanatory tooltip, and keeps charts visible in base currency with `%` disabled when average portfolio value is zero or negative
- `Gross income` and `Fees & taxes` are tracked separately alongside net `income` (including `FEE_REFUND` / `TAX_REFUND`, transfer/conversion fees, credit-card interest, and liability interest accrual)
- Percentage formatting (`src/lib/format.ts`) uses a consistent typographic minus (`−`) across Summary, table, and tooltips
- FX exchange rates are cached across period changes in React Query (`createFxRateFetcher`) with a shared `IPC_CONCURRENCY = 8` limiter and mid-flight invalidation/removal guards; `splitAdjusted` sorts quote points once and the daily loop skips zero-quantity days
- Legacy `ui.prefs` `accountId` migrates automatically to `accountIds[]`, dropping deleted account IDs and persisting resets

### Fixed

- Suppressed duplicate `"uses holdings tracking (no trade history)"` notices when an opted-in `HOLDINGS` account already reports `"has no snapshots"`
- Guarded `SummaryCard` masked `'••••'` spans against leaking sign/zero tone classes (`text-success`/`text-destructive`) when balance privacy is active
- Handled cancelled save dialogs (`false`/`null` from `files.openSaveDialog`) without falling back to clipboard or showing a false `"Saved"` toast
- Cleared open `HoldingDrawer` selection when changing period/account/group/holdings filters so switching back cannot unexpectedly reopen it
- Preserved offsetting non-zero cash `grossIncome`/`feesAndTaxes` rows in the `Income` cell instead of hiding them as `–`
- Formatted `SPLIT` activity ratios without currency prefixes in `HoldingDrawer`
- Prevented Recharts `Scatter` `type === 'none'` entries from leaking into `@wealthfolio/ui/chart` `ChartLegendContent` and `ChartTooltipContent`
- Prevented mid-flight FX cache invalidations (including TanStack Query v5 suppressed repeat invalidations) from overwriting post-invalidation rates or clearing `isInvalidated`

### Permissions

- Added `files.openSaveDialog` (used only when saving a CSV export) and `snapshots.getAll` / `snapshots.getByDate` (used only when opt-in holdings-mode attribution is enabled)

## [1.1.0] - 2026-12-27

### Added

- Sandbox-safe render error boundary (`PageErrorBoundary`) logging via `api.logger.error` with a "Try again" recovery action
- Shared `pnpm verify:bundle` script (`scripts/verify-bundle.mjs`) checking host-only bundle externals (static, side-effect, and dynamic imports), required archive contents, nested zips, and untracked `assets/` directories
- `homepage` and `repository` metadata in `manifest.json` and `engines.node` (`^22.22.2 || ^24.15.0 || >=26.0.0`) in `package.json`

### Changed

- Activity calendar days now follow `settings.timezone` (preserving date-only `YYYY-MM-DD` strings verbatim and warning on invalid timezones); the page refreshes `today` on window focus and when the tab becomes visible
- Expanded Wealthfolio engine parity (`compile.rs` / `normalize.rs`): retained reinvested income (`DRIP`, `DIVIDEND_IN_KIND`, `STAKING_REWARD`), `DIVIDEND` `RETURN_OF_CAPITAL`, zero-cash `OPTION_EXERCISE`/`OPTION_ASSIGNMENT` (plus `OPTION_EXPIRE`), negative-proceeds `SELL` handling, external `CREDIT` (`metadata.flow.is_external` or `BONUS`), credit-card `INTEREST` as negative income, security transfer fees, and deterministic same-day activity ordering `(date, timestamp, rank, createdAt, id)`
- Asset profile, quote, and FX IPC concurrency is bounded (`8` in-flight requests, halting queued workers on first error); `loadBase` skips `HOLDINGS` accounts and non-`POSTED` activities, and quote fetches and profile warnings are skipped for holdings closed before the period start
- Sidebar link label changed from `"portfolio-insights"` to `"Portfolio Insights"`
- Summary return explanations now use accessible, left-aligned `@wealthfolio/ui` tooltips instead of native `title` attributes
- Contribution chart card is omitted when average portfolio value is zero or negative

### Fixed

- Third-currency settlement FX rates are now fetched for foreign-currency `BUY`/`SELL` trades settled in `accountCurrency`, and non-positive, non-finite, or unparseable `fxRate` values are rejected
- Contributions are now left uncomputable (`–`) when average portfolio value is negative (not only zero), preventing sign inversion in summary and holding percentages
- `resyncPrices` now prevents listener/timeout/abort races, supports `AbortSignal` (aborting on unmount without error toasts), isolates teardown and synchronous subscribe errors, and keeps cached asset names across loading transitions
- Empty minor-unit quote entries (e.g. `GBp` with no points) no longer override trade-currency fallbacks; `tradePrices` ignore non-positive prices and currency-mismatched activities
- Asset-line lookup is now lazy so rank-0 `SPLIT` or ignored activities cannot poison currency fallback on unquoted assets; reinvested income with `amount: "0"` falls back to `unitPrice` or market close instead of shifting income into price effect
- Mixed-format and offset ISO string timestamps are normalized to canonical UTC ISO so same-instant rows fall through to `sameInstantRank`
- Closing pre-`start` holdings before FX/price resolution eliminates spurious `"No quotes"` / `"No prices"` warnings
- Saved `ui.prefs` are validated and sanitized (`parsePrefs`/`parseDay`), slow `storage.get` responses cannot overwrite user edits, invalid/inverted custom ranges are guarded, and deleted-account fallback to `all` is persisted on the next preference change
- `AddonRoute` now guards against missing addon context after disable
- Custom Y-axis tick labels in the contribution chart use `fill-muted-foreground` for dark mode
- Table sorting pins `null` contributions to the bottom in both ascending and descending order
- Negative-zero rounding dust (`-0.00` / `-0.00%` / `-0.0%`) is clamped across table cells (including footer), Summary, chart tooltip, and X-axis ticks
- Replaced invalid `<h5>` (`AlertTitle`) inside the collapsible "Missing prices" `<summary>` with a styled `<span>`
- `pnpm package` now removes any prior zip, passes `-x '*.zip'`, and only includes `assets/` when present so repeated runs stay clean and do not leave an untracked empty directory

### Security

- Upgraded `vite` to `^7.3.8` and added major-scoped `pnpm.overrides` for transitive devDependencies (`body-parser@^1.0.0`, `qs@^6.0.0`, `es-toolkit@^1.0.0`, `semver@^6.0.0`); `pnpm audit --prod` reports 0 vulnerabilities
- Pinned all GitHub Actions in `.github/workflows/ci.yml` and `.github/workflows/release-bundle.yml` to full commit SHAs and added `pnpm audit --prod` and `pnpm verify:bundle` to both workflows

## [1.0.2] - 2026-10-08

### Fixed

- Expired options (Wealthfolio's `OPTION_EXPIRY` adjustments) now close the position; before, they stayed in the table at their last price in every later period
- Options are valued per contract using the asset's contract multiplier (usually 100); before, they were valued as single shares. Needs the new `assets.getProfile` permission

## [1.0.1] - 2026-10-06

### Changed

- Faster loading: settings, accounts and activities load alongside the saved preferences, exchange rates and Wealthfolio's TWR are fetched in parallel with price history, and exchange-rate batches are sent together
- Switching period no longer reloads activities and price history; only exchange rates and the TWR are fetched for the new period

## [1.0.0] - 2026-10-05

First release.

### Added

- Portfolio Insights page with per-holding FX attribution and contribution analysis
  - Period selector (1M, 3M, YTD, 1Y, since inception, custom) and account filter; the last choice is remembered in addon storage
  - Summary of currency effect, total gain, simple return on average capital, and Wealthfolio's TWR for comparison; hovering either return explains how it is calculated
  - Contribution chart split into price, FX and income; long fund names are shortened, with the full name on hover
  - Sortable table per holding and per cash currency, with totals and amounts in the base currency; income, price and FX effects also show their share of average capital as %
  - Contributions shown as % of average capital
- Attribution engine (`src/lib/attribution`): daily price/FX/income attribution in decimal maths, with vitest unit tests
  - Income converted at the payment-date FX rate; trades take effect from the next day
  - Foreign cash gets an FX-only line; sold holdings stay in the report
  - Cash booking and splits follow Wealthfolio's own engine (settlement via `fxRate`, `amount` as final cash, split ratio from `amount` or `quantity`, duplicate splits merged, unadjusted quotes detected)
- Reconciliation check per holding and for the total; failures are shown on the page
- Data checks: prices and FX rates are forward-filled, and gaps over 5 days while a holding is held are flagged
  - The "Missing prices" alert is collapsible and shows how many holdings are affected
  - "Re-sync prices" asks Wealthfolio to re-download a holding's quote history, reloads the report, and says whether the gap is still there
- Funds whose symbol is a Morningstar id (e.g. `0P0001AF7U`) are shown by name
- Holdings-mode accounts (no trade history) are excluded with a note

### Compatibility

- Requires Wealthfolio 3.9.0 or newer
- Permissions: accounts, settings, activities, quotes, currency rates, performance, market-data sync and portfolio update events; no network access
