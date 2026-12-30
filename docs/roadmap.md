# Roadmap & Future Report Ideas

Ideas for reports Wealthfolio does not provide natively that fit `portfolio-insights`'s sandboxed client-side addon architecture (using only `ctx.api.*` — no backend or external `fetch` required). Items are grouped by data/permission requirements.

> **Already shipped:** Daily per-holding Price / FX / Net Income attribution, reconciliation, rollups (`Holding`, `Currency`, `Account`, `Account group`, `Asset type`), holding drill-down, CSV export, opt-in `HOLDINGS`-mode snapshot approximation, and the **Risk** view (Euler volatility attribution, pairwise correlation matrix, underwater drawdown curve with recovery stats, and historical 95% daily VaR / CVaR).

## 1. Zero New Data or Permissions (reuses already-loaded data)

- **Fee & Cost Drag Report:** Split commissions, platform/management fees, transfer fees, and taxes separately (currently grouped into `feesAndTaxes`), broken down by account, account group, asset, and `metadata.charges` label. Show cumulative drag, % of average capital, and % of gross return/income. _(Covers explicit activity charges only; Wealthfolio does not store fund expense ratios/TER.)_
- **Dividend Withholding Tax & Tax-Year Summary:** Gross dividend vs. tax withheld vs. `TAX_REFUND` credits by tax year, account, currency, and asset, with effective withholding rate (`tax / grossDividend`) and RFC-4180 CSV export.
- **FX Exposure & Sensitivity Report:** Stacked currency exposure over time (base-currency value by currency), local-currency vs. base-currency return comparison, and a `±10%` FX shock sensitivity table per currency pair.
- **Capital Flows & Payback Report:** Break down deposits, withdrawals, internal transfers, DRIP, and interest over time; add holding payback (% of original cost recovered via dividends and partial sales).
- **Printable Annual / Quarterly Report Card (HTML Export):** Use `files.openSaveDialog` to export a self-contained print-to-PDF HTML report combining attribution summary, top contributors/detractors, fees & taxes, dividends, and risk metrics for any period.

### Deferred Risk View Enhancements

- Rolling 30D / 90D / 1Y volatility and return curves
- Best / worst days and months summary table
- Per-holding risk sparkline or contribution summary inside `HoldingDrawer`
- CSV export for the `Risk breakdown` table
- Legend entry/key for the `Avg weight` dot on `RiskContributionChart` (currently shown in the tooltip only)
- Optional `border-separate` table styling on `CorrelationMatrix` if sticky collapsed borders clip in Safari 16 / Firefox 104 during horizontal scroll

## 2. Small SDK Expansion (uses already-exposed `ctx.api.*` methods)

Adding `portfolio.getHoldings` (available in SDK `3.9+`) unlocks:

- **Sector / Region / Asset-Class Attribution:** Read `Holding.instrument.classifications` (`sectors`, `regions`, `assetClasses`, `riskCategory`, `customGroups` with weights) to add classification rollups directly to `Group by` (including weighted splits for multi-sector ETFs), plus HHI / Effective N concentration metrics.
- **Tax-Loss Harvesting & Lot Aging:** Use `Holding.lots[]` (open dates, quantities, cost basis) alongside recent `BUY`/`SELL` activities to bucket short-term vs. long-term unrealized gains/losses, highlight harvestable losses, and flag configurable potential wash-sale windows (informational only, not tax advice).
- **Forward Dividend Calendar, Yield on Cost & Dividend Growth:** Combine `Holding` market value/cost basis with split-adjusted dividend history for TTM yield, Yield on Cost (YoC), payout cadence, 3Y/5Y dividend growth CAGR, and an estimated next-12-month calendar. _(Optional `market.fetchDividends` integration can enrich schedules on newer Wealthfolio hosts.)_
- **Unified Lifecycle P&L:** Single per-holding view combining realized gains, unrealized gains, net income, FX effect, and fees/taxes.

## 3. Not Easily Doable from an Addon Today (SDK Limits)

These are not exposed by Wealthfolio's addon `HostAPI` (would require new host APIs or declared `network.allowedHosts` external requests):

- **ETF look-through / underlying overlap** (requires external holdings composition data)
- **Fund expense ratio (TER) drag** (not stored on asset profiles)
- **Arbitrary unheld benchmark comparisons** (beta, alpha, R², tracking error, upside/downside capture against arbitrary tickers — `quotes.getHistory` only covers held assets, and `performance.calculateHistory('symbol', ...)` only covers tracked symbols)
- **Pre-computed `realizedSales`, `taxonomies`, `portfolios` CRUD lists, or `netWorthHistory`** (addons must derive equivalents from activities, holdings, and `alternativeAssets.getAll()`)
- **Dashboard / Overview widget injection** (`AddonContext` supports sidebar items and standalone routes only)
