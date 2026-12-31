# Roadmap & Future Report Ideas

Ideas for reports Wealthfolio does not provide natively that fit `portfolio-insights`'s sandboxed client-side addon architecture (using only `ctx.api.*` — no backend or external `fetch` required). Items are grouped by data/permission requirements.

> **Already shipped:** Daily per-holding Price / FX / Net Income attribution, reconciliation, rollups (`Holding`, `Currency`, `Account`, `Account group`, `Asset type`), holding drill-down, CSV export, opt-in `HOLDINGS`-mode snapshot approximation, and the **Risk** view (Euler volatility attribution, pairwise correlation matrix, underwater drawdown curve with recovery stats, and historical 95% daily VaR / CVaR).

## Suggested Build Order

1. **Fee & Cost Drag + Withholding Tax** — highest immediate value, zero new permissions, reuses `activities` already loaded.
2. **Cash Drag + FX Exposure & Sensitivity** — smallest lift, reuses `averageWeightPct`, `fxToBase`, and `daily` already in memory.
3. **Sector / Region / Asset-Class Attribution** — adds `portfolio.getHoldings`, extends the existing `Group by` selector cleanly.
4. **Forward Dividend Calendar / YoC / Growth** — moderate lift, high user value.
5. **Tax-Loss Harvesting / Lot Aging** & **Printable HTML Report Card** — useful, higher edge-case surface.

## 1. Zero New Data or Permissions (reuses already-loaded data)

- **Fee & Cost Drag Report:** Break down commissions, platform/management fees, transfer fees, and taxes by account, account group, asset, and `metadata.charges` label. Show cumulative drag, % of average capital, and % of gross return/income.
  - _Implementation caveat:_ In `attribute.ts`, `BUY`/`SELL` commissions and stamp duties are folded into `priceEffect` (because `amount` is final cash), and `DIVIDEND` withholding tax is already netted out of `amount` (`grossIncome` tracks net dividends). Only standalone `FEE`/`TAX`, `CREDIT_CARD` interest / `LIABILITY_INTEREST_ACCRUAL`, `FEE_REFUND`/`TAX_REFUND`, and security `TRANSFER` fees hit `feesAndTaxes`. Read `fee`, `tax`, and `metadata.charges` directly from `base.data.activities` (and reconstruct `grossDividend = net + fee + tax`) without double-counting against `priceEffect`. Covers explicit activity charges only; Wealthfolio does not store fund expense ratios/TER.
- **Dividend Withholding Tax & Tax-Year Summary:** Gross dividend (`net + fee + tax`, matching Wealthfolio's final-amount semantics) vs. tax withheld vs. `TAX_REFUND` credits by **tax year, account, currency, and asset**, with effective withholding rate (`tax / grossDividend`) and RFC-4180 CSV export.
  - _Implementation caveat:_ `ActivityDetails` exposes no issuer/tax-domicile country field (`AssetClassifications.regions` is exposure region, which misclassifies e.g. an Irish-domiciled S&P 500 ETF), so do not group by country.
- **Cash Drag Analysis:** Use `averageWeightPct` and standalone returns already produced by `attribute.ts` to quantify how holding cash helped or hurt relative to the invested-only portfolio (e.g., _"15% avg cash dragged return by −1.4 pp"_).
- **FX Exposure & Sensitivity Report:** Stacked currency exposure over time (base-currency value by currency), local-currency vs. base-currency return comparison, and a `±10%` FX shock sensitivity table per currency pair.
- **Capital Flows & Payback Report:** Break down deposits, withdrawals, internal transfers, DRIP, and interest over time; add holding payback (% of original cost recovered via dividends and partial sales).
- **Period-Scoped Realized Gains (FIFO / Avg-Cost):** `realizedSales` is not exposed to addons, though `portfolio-insights` already parses all trades and splits. Only worth building if paired with short-term vs. long-term holding-period tax buckets (plain realized gain bars already exist in Wealthfolio).
- **Printable Annual / Quarterly Report Card (HTML Export):** Use `files.openSaveDialog(content, fileName)` (accepts string `.html` content in SDK `3.9+`) to export a self-contained print-to-PDF HTML report combining attribution summary, top contributors/detractors, fees & taxes, dividends, and risk metrics for any period. Must use inline CSS with zero external assets/fonts to render offline.

### Deferred Risk View Enhancements

- Rolling 30D / 90D / 1Y volatility and return curves
- Best / worst days and months summary table
- Per-holding risk sparkline or contribution summary inside `HoldingDrawer`
- CSV export for the `Risk breakdown` table
- Legend entry/key for the `Avg weight` dot on `RiskContributionChart` (currently shown in the tooltip only)
- Optional **trading-day (`252`) vs. calendar-day (`365`) annualization** toggle/note (currently fixed at `ANNUALIZATION_DAYS = 365`, whereas many equity tools use `252`)
- Optional `border-separate` table styling on `CorrelationMatrix` if sticky collapsed borders clip in Safari 16 / Firefox 104 during horizontal scroll

## 2. Small SDK Expansion (uses already-exposed `ctx.api.*` methods)

Adding the **`portfolio`** permission (`portfolio.getHoldings`) in `manifest.json` unlocks the following on SDK `3.9+`. _(Note: in SDK `3.9.0`, `portfolio.getHoldings(accountId: string)` takes a single `accountId` string — the `AccountScope | string` signature arrived in later versions like `3.14` — so fetch per account with bounded concurrency to preserve `minWealthfolioVersion: "3.9.0"` compatibility.)_

- **Sector / Region / Asset-Class Attribution:** Read `Holding.instrument.classifications` (`sectors`, `regions`, `assetClasses`, `riskCategory`, `customGroups` with weights) to add classification rollups directly to `Group by` (including weighted splits for multi-sector ETFs), plus HHI / Effective N concentration metrics.
- **Tax-Loss Harvesting & Lot Aging:** Use `Holding.lots[]` alongside recent `BUY`/`SELL` activities to bucket short-term vs. long-term unrealized gains/losses, highlight harvestable losses, and flag configurable potential wash-sale windows (informational only, not tax advice).
  - _Implementation caveat:_ SDK `3.9` `Lot` is `{ id, positionId, acquisitionDate, quantity, costBasis, acquisitionPrice, acquisitionFees }` with **no currency field** (verify and document local vs. base semantics at implementation time). `HOLDINGS`-mode accounts have no lot/trade history and must be excluded rather than approximated.
- **Forward Dividend Calendar, Yield on Cost & Dividend Growth:** Combine `Holding` market value/cost basis with split-adjusted dividend history for TTM yield, Yield on Cost (YoC), payout cadence, 3Y/5Y dividend growth CAGR, and an estimated next-12-month calendar. _(Optional `market.fetchDividends` integration requires adding `market-data.fetchDividends` to `manifest.json` and depends on provider support on newer Wealthfolio hosts.)_
- **Unified Lifecycle P&L:** Single per-holding view combining realized gains, unrealized gains, net income, FX effect, and fees/taxes.
  - _Implementation caveat:_ `Holding.realizedGain` / `unrealizedGain` / `income` are **not period-parameterized** (they reflect current holding state, not the selected `start..end` range). Label as **All-time / Inception-to-date** (or derive from activities for period views) so they are not mixed with `YTD`/`1Y` attribution figures.

## 3. Not Easily Doable from an Addon Today (SDK Limits)

These are not exposed by Wealthfolio's addon `HostAPI` (would require new host APIs or declared `network.allowedHosts` external requests):

- **ETF look-through / underlying overlap** (requires external holdings composition data)
- **Fund expense ratio (TER) drag** (not stored on asset profiles)
- **Arbitrary unheld benchmark comparisons** (beta, alpha, R², tracking error, upside/downside capture against arbitrary tickers — `quotes.getHistory` only covers held assets, and `performance.calculateHistory('symbol', ...)` only covers tracked symbols)
- **Pre-computed `realizedSales`, `taxonomies`, `portfolios` CRUD lists, or `netWorthHistory`** (addons must derive equivalents from activities, holdings, and `alternativeAssets.getAll()`)
- **Dashboard / Overview widget injection** (`AddonContext` supports sidebar items and standalone routes only)
