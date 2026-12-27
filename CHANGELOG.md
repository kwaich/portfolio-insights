# Changelog

All notable changes to the portfolio-insights addon will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Summary return breakdown strip showing `Price`, `FX`, and `Income` (amount in base currency and `%` contribution), toned by rounded display value
- Accessible, keyboard-focusable FX move tooltips on foreign-currency holding and cash badges showing the period's exchange-rate move from the loaded `fxToBase` series

### Changed

- Holdings table mutes rounded-zero cells (`text-muted-foreground`), renders `–` (with an `sr-only` "Not applicable" label) for structurally non-applicable zero components (Price/Income on cash lines, FX on base-currency lines), and keeps the `Holding` column sticky on horizontal scroll
- Contribution chart legend order now matches the bar stack (`Price`, `FX`, `Income`), row height is tightened to 26px, and the X-axis domain/ticks fit the stacked bar extents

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
