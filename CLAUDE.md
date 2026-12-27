# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A [Wealthfolio](https://wealthfolio.app) addon (SDK 3.9) with one page: per-holding FX attribution (price / FX / income effects) and contribution analysis (pp of average capital). It builds to a single ES module (`dist/addon.js`) that the Wealthfolio host loads into a sandbox.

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
pnpm format                       # prettier --write . (CI runs pnpm format:check)
pnpm bundle                       # clean + build + zip dist/<name>-<version>.zip for distribution
```

## Architecture

- **Entry point:** `src/addon.tsx` default-exports an `AddonEnableFunction`. The host calls it with an `AddonContext` (`ctx`) that exposes `ctx.api`, `ctx.router`, `ctx.assets`, `ctx.onDisable`, etc.
- **Host owns React.** The host mounts the route component itself (`createElement(Component, { location })`) without passing `ctx`, so `enable` stashes `ctx` in a module-level `addonCtx` and the route wrapper reads it. Never call `createRoot` yourself.
- **Data fetching:** wrap pages in `QueryClientProvider` using `ctx.api.query.getClient()` — the addon's isolated React Query cache, with invalidations bridged to the host.
- **Routing/navigation is declared in `manifest.json`** (`contributes.routes` / `contributes.links.sidebar`), so the sidebar renders without booting the addon. The `id` passed to `ctx.router.add` must match `contributes.routes[].id`; path is `/addons/<addon id>`.
- **Host-provided dependencies:** React, react-dom, `@wealthfolio/addon-sdk`, `@wealthfolio/ui` (incl. `/chart`), `@tanstack/react-query`, `date-fns`, `lucide-react`, `recharts` are supplied by the host at runtime. They must stay in three places in sync: `peerDependencies` in `package.json`, `hostDependencies` in `manifest.json`, and the `hostProvidedDependencies` externals list in `vite.config.ts`. Adding a new SDK subpath import requires adding it to the Vite externals list. Any other dependency gets bundled into `addon.js`.
- **UI:** use components from `@wealthfolio/ui` and Tailwind classes. The addon ships no CSS; classes are styled by the host's stylesheet.
- **Permissions:** declared in `manifest.json` (accounts.getAll, settings.get, activities.getAll, assets.getProfile, quotes.getHistory, currency.getRatesForDates, performance.calculateSummary, market-data.sync, events.onUpdateComplete/onUpdateError). Calling any other host API needs a new entry. The SDK's `dist/src/permissions.d.ts` / `PERMISSION_CATEGORIES` is the authority: only `ui, navigation, query, toast, logger, storage` are baseline (the online docs disagree).
- **Storage:** `ctx.api.storage` (key `ui.prefs`) holds UI preferences only (period, account, custom range). Never store financial data there. `localStorage` is unavailable in the sandbox.

## Code layout

- `src/lib/attribution/` is a pure TypeScript engine with no SDK imports; all money maths uses `decimal.js` (bundled). `attribute.ts` is the engine, `series.ts` does daily forward-fill and gap detection (>5 days), and `types.ts` holds the input/output shapes.
- `src/lib/load.ts` maps SDK data (activities, quote history, `getRatesForDates`) onto engine input and fetches Wealthfolio's TWR. `loadBase` (cached across period changes) reads each active asset's profile (excluding `HOLDINGS` and non-`POSTED` rows) with bounded concurrency (`IPC_CONCURRENCY = 8`) and keys `profileErrors` by `assetId` so warnings are scoped to in-scope assets. `loadAttributionInput` uses `activeAssetIds` to skip quotes for positions fully closed before `start`, filters/sorts quotes ascending before choosing `currency`, and skips empty post-filter quote entries. Several accounts are passed as `filter: { type: 'accounts', accountIds }`, which the bridge forwards but the SDK type omits; `TOTAL` is a dead legacy id. HOLDINGS-mode accounts are excluded.
- `src/lib/load.ts` also has `resyncPrices`: `market.sync` only queues a host job (despite the SDK doc), so it waits for `portfolio:update-complete` before resolving, accepts an optional `AbortSignal`, guards against partial-subscription leaks and timeout/abort races, and cleans up listeners safely.
- `src/lib/period.ts` turns a period choice into an engine range; `start` is the opening valuation date (the day before the first counted day).
- `src/pages/attribution-page.tsx` is the UI: period/account controls, summary, stacked bar chart, sortable table, and reconciliation/data-gap alerts.

## Engine conventions (keep consistent; the tests depend on them)

- Daily per line: price = q(t-1)·ΔP·X(t), fx = q(t-1)·P(t-1)·ΔX. Trades change q from t+1. The difference between a trade's cash value and its value at that day's close (execution price, fees) goes into the price effect.
- Same-day ordering mirrors Wealthfolio's `same_instant_rank` (`normalize.rs`): `(date, timestamp, rank, createdAt, id)`, with ranks `SPLIT` (0) → openings/inflows (1) → mid-lifecycle adjustments / `RETURN_OF_CAPITAL` (2) → outflows/sells/fees/taxes (3) → option closures (4).
- Splits mirror Wealthfolio (`portfolio-engine/src/resolve.rs`): the ratio comes from `amount`, falling back to `quantity`; rows for one asset within a day of each other count as one split. Quantities are in post-split units. `splitAdjusted()` detects quotes the provider didn't adjust (the close before the split is nearer ratio × the close after it than to that close) and divides the earlier closes by the ratio.
- Average capital = mean start-of-day portfolio value, cash included. Contribution = gain / average capital (`null` when average capital ≤ 0 so negative capital never inverts signs).
- Cash booking mirrors Wealthfolio's engine (`crates/portfolio-engine/src/compile.rs`): `amount` is the final cash (fees/taxes included); a BUY/SELL with a finite positive `fxRate` in a currency other than `accountCurrency` settles in the account currency at amount × fxRate. A `SELL` whose charges exceed gross proceeds (signed negative `amount`, or magnitude matching `quantity × unitPrice × multiplier − fee − tax` within one currency minor unit / 1e-8 relative) books as a cash outflow. Everything else settles in the activity currency.
- Fallback `tradePrices` are only recorded when `unitPrice > 0` (or derived reinvested cost > 0) and `activity.currency === asset.currency`, and empty quote entries are ignored so minor-unit quote currencies (e.g. `GBp`) never distort trade-currency (`GBP`) fallbacks.
- Activity calendar days use `settings.timezone` (matching Wealthfolio's `local_date`), preserving date-only `YYYY-MM-DD` strings without UTC shift and falling back to local time if `settings.timezone` is unset or invalid.
- Option and other contract quantities are scaled by the asset's contract multiplier (read from the asset profile like Wealthfolio: `metadata.option.multiplier`, else `metadata.contractMultiplier`, else 100 for options, 1 otherwise); quotes and unit prices stay per unit. `ADJUSTMENT` with `OPTION_EXPIRY` / `OPTION_EXPIRE`, or zero-cash `OPTION_EXERCISE` / `OPTION_ASSIGNMENT`, closes the position at zero.
- Reinvested income (`DIVIDEND` + `DRIP` / `DIVIDEND_IN_KIND`, `INTEREST` + `STAKING_REWARD`) is retained on the holding (adds shares and income, cash-neutral). `DIVIDEND` + `RETURN_OF_CAPITAL` returns capital (`netFlows -= net`, offsetting the ex-distribution drop in price effect, zero income). `CREDIT` with `metadata.flow.is_external === true` (or `subtype === 'BONUS'` when unmarked) is an external cash deposit rather than income. `INTEREST` on `CREDIT_CARD` accounts counts as negative income. Security transfers with `fee > 0` book the fee as negative income on the asset paid from cash. Transfers remain marked `external: true` (matching same-day legs cancel in `externalFlows`, while single-account views, excluded `HOLDINGS` counterparties, and multi-day settlements need `external: true` because `ActivityDetails` omits `sourceGroupId`).
- Activity types/subtypes the engine doesn't handle (e.g. cash-settled option exercises, `CONVERSION_OUT`/`CONVERSION_IN`, `ADJUSTMENT` + `RETURN_OF_CAPITAL` / `NOTIONAL_DISTRIBUTION`) fall to `default:` and only produce an "Ignored N X activities" warning. Check `crates/portfolio-engine/src/compile.rs` when a position looks stuck.
- Cash is a line per currency (FX-only). Dividends are income on the holding plus an internal flow into cash. Standalone FEE/TAX count as negative income.
- Reconciliation: per line gain = end − start − flows + income paid out; total gain = end − start − external flows. Failures must be shown in the UI, never hidden.

## Sandbox constraints (from README)

- Build target is Chrome/Edge 107, Firefox 104, Safari 16 (matches Wealthfolio 3.9).
- Supported: packaged images, fonts, media, CSS, WebAssembly. Files under `assets/` and `dist/assets/` are indexed automatically — load them with `ctx.assets.getBlob(path)` / `ctx.assets.getUrl(path)` (blob URLs only live for the addon's lifetime; no manifest entry needed).
- **Not available:** workers/service workers, popups, direct network requests, remote CSS imports. Get data through `ctx.api`, not `fetch`.

## Versioning

Bump `version` in both `package.json` and `manifest.json` together, and update `CHANGELOG.md` (Keep a Changelog format).

Release: commit, add a lightweight tag `vX.Y.Z`, `git push origin main vX.Y.Z`, then `gh release create vX.Y.Z --notes-file <that version's CHANGELOG section>`. Publishing the release triggers `.github/workflows/release-bundle.yml`, which builds the zip and attaches it; don't upload it by hand.
