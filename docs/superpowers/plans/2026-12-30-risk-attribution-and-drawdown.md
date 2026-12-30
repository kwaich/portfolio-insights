# Correlation, Risk Attribution & Underwater Drawdown Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `Risk` report view to `portfolio-insights` that turns the existing flow-adjusted daily attribution series into Euler volatility attribution ("who drove risk" next to "avg weight"), a pairwise correlation heatmap, an underwater drawdown curve with recovery stats, and historical tail-risk metrics (95% daily VaR / CVaR) — with zero new manifest permissions, zero new dependencies, and zero extra API calls.

**Architecture:** Add pure risk math in `src/lib/attribution/risk.ts` (zero SDK imports, `decimal.js` for daily gain differencing and flow-adjusted division, `number` arrays for covariance/correlation) and attach `daily: DailyPoint[]` to `RollupRow` in `src/lib/attribution/rollup.ts` so risk attribution works across all 5 existing `Group by` modes (`holding`, `currency`, `account`, `accountGroup`, `assetType`). Present the report through four focused components under `src/components/attribution/` orchestrated by `RiskView` and toggled from `AttributionPage` via a persisted `viewMode: 'attribution' | 'risk'` switch defaulting to `'attribution'`.

**Tech Stack:** React 19, TypeScript 5.9, `@wealthfolio/ui` (`AnimatedToggleGroup`, `Card`, `Table`, `Tooltip`, `Alert`, `Button`), `@wealthfolio/ui/chart` (`ComposedChart`, `Area`, `Bar`, `Scatter`, `XAxis`, `YAxis`, `CartesianGrid`, `ReferenceLine`, `ChartContainer`, `ChartLegend`, `ChartLegendContent`, `ChartTooltip`, `ChartTooltipContent`), `decimal.js`, `date-fns`, Vitest 5.0 + Testing Library, Playwright.

**Spec:** User request (2026-12-30) — no separate spec doc; all design decisions and exact formulas are pinned in this plan.

## Global Constraints

- Wealthfolio 3.9 sandbox target: Chrome/Edge 107, Firefox 104, Safari 16; no Web Workers, no `localStorage`, no direct `fetch`, no CSS files shipped, no `color-mix()` (not supported in Chrome 107 / Firefox 104 / Safari 16).
- Host-provided externals stay unchanged across `package.json` `peerDependencies`, `manifest.json` `hostDependencies`, and `vite.config.ts` `hostProvidedDependencies`.
- Zero new permissions in `manifest.json`; zero new runtime dependencies; zero extra host API calls (reuse `data.result` already loaded by `AttributionPage`).
- Pure calculation modules under `src/lib/attribution/**` have zero `@wealthfolio/addon-sdk` runtime imports and use `decimal.js` for money differencing/division.
- Storage (`ctx.api.storage`, key `ui.prefs`) stores UI preferences only (`viewMode: 'attribution' | 'risk'`), never financial data.
- Risk view displays only dimensionless percentages, ratios, and dates, so balance privacy mode (`useBalancePrivacy`) leaks no monetary amounts.
- Coverage gates (`pnpm test:coverage`): global lines >= 90%, branches >= 85%, functions >= 90%, statements >= 90%; `src/lib/attribution/**.ts`: lines >= 95%, branches >= 90%, functions >= 95%, statements >= 95%.
- Quality gates: `pnpm type-check`, `pnpm lint`, `pnpm format:check`, `pnpm test:coverage`, `pnpm bundle && pnpm run verify:bundle`, `pnpm test:e2e`.
- Existing `Attribution` view remains the default (`DEFAULT_PREFS.viewMode = 'attribution'`) and its existing behavior/E2E assertions stay intact.
- Deferred out of scope: `HoldingDrawer` per-holding risk sparkline, Risk table CSV export, unheld benchmark beta/alpha/tracking error (not exposed in host SDK for arbitrary tickers).

## Review Focus

1. **Zero or negative start-of-day portfolio value mid-period** (e.g., cash-out or pre-deposit days where `portfolioDaily[i - 1].value <= 0`): those days must be skipped from return/covariance calculations (tracked in `skippedDays`) and hold the drawdown wealth index flat instead of producing `NaN`/`Infinity` or fake drawdowns. (Pinned in Task 1.)
2. **Constant / zero-variance lines** (e.g., base-currency `Cash USD` where `Δgain === 0` every day): must contribute `0` to volatility and risk share, show `null` (`–`) for off-diagonal correlation pairs (never `NaN`), and never throw on division by zero. (Pinned in Task 1 & Task 4.)
3. **Portfolio with zero total volatility** (100% base-currency cash or completely flat prices across the entire range): `annualizedVolatilityPct === 0`, `riskSharePct` is `null` for all rows, `diversificationRatio` is `null`, `maxDrawdownPct === 0`, and UI renders cleanly without `NaN%`. (Pinned in Task 1 & Task 3.)
4. **Short date range (`obsCount < 5` for risk metrics, `obsCount < 20` for 95% VaR/CVaR)**: `computeRiskReport` returns `hasEnoughData: false` when `obsCount < 5` and `var95Pct: null` / `cvar95Pct: null` when `obsCount < 20`; `RiskView` shows a clear guidance alert and `RiskSummaryCard` explains the 20-day minimum for VaR/CVaR. (Pinned in Task 1, Task 3 & Task 5.)
5. **Single-day or extreme-loss drawdown day (`1 + r_i <= 0`) and multi-account `Group by` transfers**: clamping wealth index at `0` prevents negative wealth index inversion; `buildRollup` attaching `daily` preserves `∑_g daily_g[i].gain === result.daily[i].gain` across all 5 `GroupBy` modes including inter-account transfers. (Pinned in Task 1 & Task 2.)

## File Structure

| File                                                                   | Responsibility                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/attribution/risk.ts` (create)                                 | Pure risk engine: `MIN_RISK_DAYS`, `MIN_VAR_DAYS`, `ANNUALIZATION_DAYS`, `computeRiskReport(...)` returning Euler volatility attribution, correlation matrix, underwater drawdown series & stats, and historical 95% VaR/CVaR.                           |
| `src/lib/attribution/risk.test.ts` (create)                            | Unit tests for Euler sum identity, hedging/negative risk share, zero-variance cash, wipeout clamping, drawdown recovery/unrecovered episodes, VaR/CVaR threshold, and insufficient-data guards (Review Focus #1–#5).                                     |
| `src/lib/attribution/rollup.ts` (modify)                               | Add `daily: DailyPoint[]` to `RollupRow` across all 5 `GroupBy` modes (`holding`, `currency`, `assetType`, `account`, `accountGroup`).                                                                                                                   |
| `src/lib/attribution/rollup.test.ts` (modify)                          | Add assertions proving `∑_g daily_g[i].gain === result.daily[i].gain` for every day in every group mode (Review Focus #5).                                                                                                                               |
| `src/components/attribution/risk-summary-card.tsx` (create)            | Headline (top risk driver & diversification) + KPI row (Annualized vol, Max drawdown + dates, Current drawdown, Diversification ratio/benefit, 95% daily VaR/CVaR, Active days) with tooltips.                                                           |
| `src/components/attribution/risk-summary-card.test.tsx` (create)       | Unit tests for normal, flat-portfolio, unrecovered drawdown, and `< 20`-day VaR states (Review Focus #3 & #4).                                                                                                                                           |
| `src/components/attribution/drawdown-chart.tsx` (create)               | Underwater drawdown `ComposedChart` + `Area` (`<= 0%`), `ReferenceLine` at `0%`, tight `niceAxis` Y-domain pinned at `0`, tooltip showing date, drawdown %, and peak date.                                                                               |
| `src/components/attribution/drawdown-chart.test.tsx` (create)          | Unit tests for axis domain, tooltip, zero-drawdown flat series, and empty-series guard.                                                                                                                                                                  |
| `src/components/attribution/risk-contribution-chart.tsx` (create)      | Horizontal diverging `ComposedChart` (`layout="vertical"`, `stackOffset="sign"`) showing `Risk share (%)` or `Vol contribution (pp)` bars + `Avg weight (%)` `Scatter` dot, Top 6 / Bottom 6 collapse above 12 rows, `ResizeObserver` responsive Y-axis. |
| `src/components/attribution/risk-contribution-chart.test.tsx` (create) | Unit tests for unit toggle, negative hedge bar, weight marker, collapse/expand, and legend/tooltip filtering.                                                                                                                                            |
| `src/components/attribution/correlation-matrix.tsx` (create)           | Accessible HTML `<table>` heatmap capped at top 12 rows by `                                                                                                                                                                                             | riskSharePct                                                                                                                                                              | `, theme-safe opacity overlay (`bg-success`/`bg-destructive` `<span style={{ opacity }} />`, no `color-mix()`), keyboard-focusable tooltip buttons, `–`for`null` cells. |
| `src/components/attribution/correlation-matrix.test.tsx` (create)      | Unit tests for matrix symmetry, `null` cash cells, >12 row cap notice, and tooltip values (Review Focus #2).                                                                                                                                             |
| `src/components/attribution/risk-view.tsx` (create)                    | Orchestrates `computeRiskReport`, insufficient-data alert (`obsCount < 5`), `RiskSummaryCard`, `DrawdownChart`, `RiskContributionChart`, `CorrelationMatrix`, and sortable `RiskTable` with footer totals.                                               |
| `src/components/attribution/risk-view.test.tsx` (create)               | Component tests for sorting, insufficient-data alert, null-pinned sort, and footer totals matching portfolio metrics.                                                                                                                                    |
| `src/pages/attribution-page.tsx` (modify)                              | Add `viewMode: 'attribution'                                                                                                                                                                                                                             | 'risk'`to`Prefs`(default`'attribution'`), `AnimatedToggleGroup` (`aria-label="Report view"`), render `RiskView`when`'risk'`, clear drawer selection when switching views. |
| `src/pages/attribution-page.test.tsx` (modify)                         | Integration tests for `Attribution` ↔ `Risk` toggle, preference persistence, `Group by` propagation, balance-hidden rendering, and `< 5`-day fallback (Review Focus #4).                                                                                 |
| `e2e/portfolio-insights.spec.ts` (modify)                              | Add one Playwright E2E test exercising the `Risk` view and verifying zero `NaN`/`undefined`/console errors.                                                                                                                                              |

---

### Task 1: Pure risk calculation engine (`src/lib/attribution/risk.ts`)

**Files:**

- Create: `src/lib/attribution/risk.ts`
- Test: `src/lib/attribution/risk.test.ts`

**Interfaces:**

- Consumes: `DailyPoint`, `PortfolioDailyPoint` from `./types`
- Produces:

  ```ts
  export const ANNUALIZATION_DAYS = 365;
  export const MIN_RISK_DAYS = 5;
  export const MIN_VAR_DAYS = 20;

  export interface RiskGroupInput {
    key: string;
    label: string;
    kind: 'asset' | 'cash' | 'group';
    currency: string;
    averageWeightPct: number | null;
    daily: DailyPoint[];
  }

  export interface RiskRow {
    key: string;
    label: string;
    kind: 'asset' | 'cash' | 'group';
    currency: string;
    averageWeightPct: number | null;
    /** Euler contribution to annualized portfolio volatility in percentage points; null if obsCount < MIN_RISK_DAYS. */
    volContributionPp: number | null;
    /** Share of portfolio variance/volatility in percent (sums to 100%, can be negative for hedges); null if portfolio vol is 0 or obsCount < MIN_RISK_DAYS. */
    riskSharePct: number | null;
    /** Annualized volatility of this group's portfolio-return contribution series (in pp). */
    standaloneVolPct: number | null;
    /** riskSharePct - averageWeightPct (positive means driving more risk than weight). */
    riskMinusWeightPp: number | null;
  }

  export interface DrawdownPoint {
    date: string;
    /** Always <= 0, in percent (e.g. -6.2 for -6.2%). */
    drawdownPct: number;
    peakDate: string;
  }

  export interface CorrelationMatrixData {
    keys: string[];
    labels: string[];
    /** Symmetric N×N matrix; values in [-1, 1], null when either series has zero variance. */
    values: (number | null)[][];
  }

  export interface RiskReport {
    obsCount: number;
    skippedDays: number;
    hasEnoughData: boolean;
    /** Annualized portfolio volatility in percent (sqrt(365) * sample std of daily returns * 100); null if obsCount < MIN_RISK_DAYS. */
    annualizedVolatilityPct: number | null;
    sumStandaloneVolPct: number | null;
    diversificationRatio: number | null;
    diversificationBenefitPct: number | null;
    rows: RiskRow[];
    correlation: CorrelationMatrixData;
    drawdownSeries: DrawdownPoint[];
    maxDrawdownPct: number;
    maxDrawdownPeakDate: string | null;
    maxDrawdownTroughDate: string | null;
    maxDrawdownRecoveryDate: string | null;
    /** Calendar days from max-drawdown peak to recovery (or to `end` if unrecovered); 0 when flat. */
    maxDrawdownDurationDays: number;
    longestUnderwaterDays: number;
    currentDrawdownPct: number;
    currentDrawdownDays: number;
    /** Historical 95% daily VaR in percent (<= 0 typically); null when obsCount < MIN_VAR_DAYS. */
    var95Pct: number | null;
    /** Historical 95% daily CVaR / Expected Shortfall in percent; null when obsCount < MIN_VAR_DAYS. */
    cvar95Pct: number | null;
  }

  export function computeRiskReport(params: { portfolioDaily: PortfolioDailyPoint[]; groups: RiskGroupInput[] }): RiskReport;
  ```

- [ ] **Step 1: Write failing tests in `src/lib/attribution/risk.test.ts`**

  Include helpers building synthetic `PortfolioDailyPoint[]` / `RiskGroupInput[]` arrays covering:
  - `it('computes Euler risk attribution summing exactly to portfolio volatility and 100% risk share')`: 2 positively correlated volatile holdings over 10 days; assert `sum(rows.volContributionPp)` matches `annualizedVolatilityPct` to `1e-9`, `sum(rows.riskSharePct)` matches `100` to `1e-9`, and `diversificationRatio > 1`.
  - `it('assigns negative riskSharePct and negative volContributionPp to an offsetting hedge')`: Asset A moves `[+2, -3, +1, -2, +4, -1]`, Hedge B moves `[-1, +1.5, -0.5, +1, -2, +0.5]`; assert `hedge.riskSharePct < 0`, `correlation.values[0][1]` is `-1`, and `sum(riskSharePct)` is `100`.
  - `it('handles constant zero-variance lines (base cash) with zero risk share and null correlations')`: Cash line has flat `gain = 0` every day alongside a volatile equity; assert `cash.volContributionPp === 0`, `cash.riskSharePct === 0`, `cash.standaloneVolPct === 0`, and off-diagonal cash correlation cells are `null`.
  - `it('returns null risk shares and zero drawdown for a flat zero-volatility portfolio')`: Assert `annualizedVolatilityPct === 0`, `diversificationRatio === null`, every `row.riskSharePct === null`, `maxDrawdownPct === 0`, `maxDrawdownDurationDays === 0`, `currentDrawdownDays === 0`.
  - `it('skips days with non-positive start-of-day portfolio value and holds wealth index flat')`: Day 0–2 have `value = 0`, day 3 onward have `value > 0` with 6 valid return days; assert `skippedDays === 3`, `obsCount === 6`, no `NaN`/`Infinity`, and drawdown series stays `0` during skipped days.
  - `it('clamps wealth index at zero on a total-wipeout return (r <= -1)')`: One day drops `-120%` (`gain` delta `-120` on `value = 100`); assert `drawdownPct >= -100` and no negative wealth index inversion on later days.
  - `it('tracks drawdown peak, trough, recovery date, and longest underwater streak accurately')`: Construct two drawdowns — a shallow recovered drawdown (5 days) and a deeper unrecovered drawdown at end — verifying `maxDrawdownPct`, `maxDrawdownPeakDate`, `maxDrawdownTroughDate`, `maxDrawdownRecoveryDate === null`, `maxDrawdownDurationDays`, `currentDrawdownPct < 0`, and `currentDrawdownDays`. Also test a fully recovered max drawdown where `maxDrawdownRecoveryDate` is set and `currentDrawdownPct === 0`.
  - `it('enforces MIN_RISK_DAYS = 5 and MIN_VAR_DAYS = 20 thresholds cleanly')`: Test with `4` valid days (`hasEnoughData === false`, `annualizedVolatilityPct === null`), `19` valid days (`hasEnoughData === true`, `var95Pct === null`, `cvar95Pct === null`), and `20` valid days (known sorted returns where 5th percentile worst return is exact `-5%` and CVaR is the exact mean of the tail).

- [ ] **Step 2: Run test to verify it fails**

  Run: `pnpm vitest run src/lib/attribution/risk.test.ts`
  Expected: FAIL with module `./risk` not found.

- [ ] **Step 3: Implement `src/lib/attribution/risk.ts`**

  Exact algorithm notes:
  - Daily return observations: loop `i = 1..portfolioDaily.length - 1`; if `portfolioDaily[i - 1].value.lte(0)`, increment `skippedDays` and keep wealth index `W` unchanged. Otherwise compute `r_p = portfolioDaily[i].gain.minus(portfolioDaily[i - 1].gain).div(portfolioDaily[i - 1].value).toNumber()` and for each group `g`, `c_{g} = g.daily[i].gain.minus(g.daily[i - 1].gain).div(portfolioDaily[i - 1].value).toNumber()` (guard missing `g.daily[i]` / `g.daily[i - 1]` as `0` only if lengths mismatch).
  - Wealth index drawdown: start `W = 1`, `peak = 1`, `peakDate = portfolioDaily[0]?.date ?? null`, `underwaterStart: string | null = null`. On active day `i`: `W = Math.max(0, W * (1 + r_p))`. If `W >= peak`, update `peak = W`, `peakDate = date`, close any active underwater episode (including setting `maxDrawdownRecoveryDate` if the episode matches the max drawdown trough and wasn't yet recovered!). Compute `dd = peak > 0 ? ((W / peak) - 1) * 100 : 0` (clamp `[-100, 0]`).
  - Use `diffDays` from `./series` for `maxDrawdownDurationDays`, `longestUnderwaterDays`, and `currentDrawdownDays`.
  - Sample variance/covariance denominator is `m - 1` (`m = obsCount`). Annualize volatility with `Math.sqrt(ANNUALIZATION_DAYS)` (`365`).
  - Correlation matrix: compute `cov(c_g, c_h) / (sd_g * sd_h)` clamped to `[-1, 1]`; `null` when either `sd === 0` or `obsCount < MIN_RISK_DAYS`; `1` on the diagonal when `sd > 0`.
  - Historical 95% daily VaR: sort `r_p` ascending; `cutoffIdx = Math.max(0, Math.floor(obsCount * 0.05) - 1)` when `obsCount >= MIN_VAR_DAYS` (Wait: verify with `obsCount = 20`: `Math.floor(20 * 0.05) - 1 = 0`, so `var95 = sorted[0]`, `cvar95 = mean(sorted.slice(0, 1))` — exact 5% tail of 20 observations!). Return percentages (`* 100`).
  - Sort `rows` by `riskSharePct` descending (nulls last, tie-break by `label` ascending) or leave sorting to `RiskView`? Keep input order deterministic and sort by `label` or `|riskSharePct|` in `CorrelationMatrix` / `RiskView`.

- [ ] **Step 4: Run test to verify it passes**

  Run: `pnpm vitest run src/lib/attribution/risk.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src/lib/attribution/risk.ts src/lib/attribution/risk.test.ts
  git commit -m "feat: add pure risk attribution, correlation, and drawdown engine"
  ```

---

### Task 2: Attach `daily` series to `RollupRow` (`src/lib/attribution/rollup.ts`)

**Files:**

- Modify: `src/lib/attribution/rollup.ts:1-260`
- Test: `src/lib/attribution/rollup.test.ts`

**Interfaces:**

- Consumes: `DailyPoint` from `./types`
- Produces: `RollupRow` extended with `daily: DailyPoint[]` for every `GroupBy` mode (`holding`, `currency`, `assetType`, `account`, `accountGroup`).

- [ ] **Step 1: Write failing tests in `src/lib/attribution/rollup.test.ts`**

  Add tests asserting that for **all 5 `GroupBy` values** (`holding`, `currency`, `assetType`, `account`, `accountGroup` — including a multi-account same-day inter-account transfer fixture):
  - Every `row.daily.length === result.daily.length` and dates align exactly (`row.daily.map(d => d.date)` equals `result.daily.map(d => d.date)`).
  - For every day index `i`, summing `row.daily[i].gain` across all rollup rows equals `result.daily[i].gain` within `0.0001`.
  - For `holding`, `row.daily === row.line.daily`.

- [ ] **Step 2: Run test to verify it fails**

  Run: `pnpm vitest run src/lib/attribution/rollup.test.ts`
  Expected: FAIL (`row.daily` is `undefined`).

- [ ] **Step 3: Update `src/lib/attribution/rollup.ts`**

  - Add `daily: DailyPoint[];` to `RollupRow`.
  - Add a tiny helper `sumDailySeries(lines: LineResult[]): DailyPoint[]`: given non-empty `lines`, folds `lines[0].daily.length` days summing `priceEffect`, `fxEffect`, `income`, `gain`, and `value` with `Decimal`.
  - In `buildLineGroupRows`: include `daily: sumDailySeries(g.lines)`.
  - In `holding` branch: include `daily: line.daily`.
  - In `account` / `accountGroup` branch: include `daily: partResult.daily` (already computed on line 225!).

- [ ] **Step 4: Run test to verify it passes**

  Run: `pnpm vitest run src/lib/attribution/rollup.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src/lib/attribution/rollup.ts src/lib/attribution/rollup.test.ts
  git commit -m "feat: include daily attribution series on rollup rows"
  ```

---

### Task 3: `RiskSummaryCard` and `DrawdownChart`

**Files:**

- Create: `src/components/attribution/risk-summary-card.tsx`
- Create: `src/components/attribution/risk-summary-card.test.tsx`
- Create: `src/components/attribution/drawdown-chart.tsx`
- Create: `src/components/attribution/drawdown-chart.test.tsx`

**Interfaces:**

- Consumes: `RiskReport` from `../../lib/attribution/risk`; `fmtPct`, `fmtUnsignedPct`, `niceAxis`, `clampZero` from `../../lib/format`
- Produces:
  - `export function RiskSummaryCard({ report, start, end }: { report: RiskReport; start: string; end: string }): JSX.Element`
  - `export function DrawdownChart({ series, maxDrawdownTroughDate, height }: { series: DrawdownPoint[]; maxDrawdownTroughDate?: string | null; height?: number }): JSX.Element`

- [ ] **Step 1: Write failing tests for `RiskSummaryCard` and `DrawdownChart`**

  In `risk-summary-card.test.tsx`:
  - `it('summarizes top risk driver and renders volatility, drawdown dates, diversification, VaR/CVaR, and active days')`: pass a report with 2 rows (65% and 35% risk share), recovered max drawdown, `obsCount = 30`, `var95Pct = -2.1`, `cvar95Pct = -3.4`. Assert headline names top risk driver and `65.00%` (unsigned), Volatility has no leading `+`, Max drawdown shows signed `−6.20%` with `peak → trough → recovery`.
  - `it('shows unrecovered label when maxDrawdownRecoveryDate is null and explains 20-day minimum when VaR is null')`: pass `obsCount = 12`, `var95Pct = null`, `cvar95Pct = null`, `maxDrawdownRecoveryDate = null`. Assert text includes `unrecovered` / `not yet recovered` and tooltip mentions `20` days.
  - `it('renders flat zero-volatility state without NaN')`: pass `annualizedVolatilityPct = 0`, `diversificationRatio = null`, `riskSharePct = null`. Assert no `NaN`, `0.00%` volatility, `n/a` diversification ratio.

  In `drawdown-chart.test.tsx`:
  - `it('renders underwater area series with Y-axis upper bound pinned at 0')`: verify `chart-area` with `data-key="drawdownPct"`, `y-axis-sample` `data-domain` ends at `0` (`[min, 0]`), and tooltip formats negative `%` with typographic minus `−`.
  - `it('handles flat zero-drawdown series gracefully without NaN domain')`: all `drawdownPct = 0`; assert `data-domain` is finite and ends at `0`.
  - `it('renders an empty message when series has fewer than 2 points')`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `pnpm vitest run src/components/attribution/risk-summary-card.test.tsx src/components/attribution/drawdown-chart.test.tsx`
  Expected: FAIL with missing module errors.

- [ ] **Step 3: Implement `risk-summary-card.tsx` and `drawdown-chart.tsx`**

  - **`RiskSummaryCard`** (mirrors `SummaryCard` layout with `Card`, `CardContent`, `TooltipProvider`):
    - Headline: if `annualizedVolatilityPct === 0`, `"Portfolio had zero measured volatility during this period."`; else identify highest positive `riskSharePct` row → `"<label> drove <fmtUnsignedPct(riskSharePct)> of portfolio volatility this period."` (or fallback `"Volatility was <fmtUnsignedPct(vol)> annualized this period."` when no rows).
    - KPI row (`flex flex-wrap gap-x-8 gap-y-2 text-sm`):
      - `Annualized vol` (`fmtUnsignedPct`, tooltip explaining `√365` annualization on calendar days)
      - `Max drawdown` (`fmtPct`, peak → trough → recovery or `not yet recovered`, duration days)
      - `Current drawdown` (`fmtPct`, plus `days since peak` when `< 0`)
      - `Diversification ratio` (`value.toFixed(2) + '×'` or `'n/a'`, tooltip showing standalone sum vs portfolio vol & diversification benefit pp)
      - `95% daily VaR` / `CVaR` (`fmtPct`, tooltip explaining historical 5th percentile & 20-day minimum when `null`)
      - `Active days` (`report.obsCount`, plus tooltip noting `report.skippedDays` skipped days when `> 0`)
  - **`DrawdownChart`** (mirrors `CumulativeChart` with `ComposedChart`, `Area`, `ReferenceLine`, `ChartTooltip`):
    - When `series.length < 2`, render `<p className="text-muted-foreground text-sm">Not enough active days to plot drawdown.</p>`.
    - Compute Y-axis via `niceAxis(Math.min(...series.map(p => p.drawdownPct), -0.5), 0)` so the top is always `0%` and even a flat series renders a clean axis.
    - Render `<Area type="monotone" dataKey="drawdownPct" stroke="var(--color-drawdown)" fill="var(--color-drawdown)" fillOpacity={0.25} isAnimationActive={false} />` with `chartConfig.drawdown.color = 'var(--destructive)'`.
    - Add `<ReferenceLine y={0} stroke="var(--border)" />` and optional vertical marker or note for `maxDrawdownTroughDate` inside tooltip (`Peak: ${row.peakDate}`).

- [ ] **Step 4: Run tests to verify they pass**

  Run: `pnpm vitest run src/components/attribution/risk-summary-card.test.tsx src/components/attribution/drawdown-chart.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src/components/attribution/risk-summary-card.tsx src/components/attribution/risk-summary-card.test.tsx src/components/attribution/drawdown-chart.tsx src/components/attribution/drawdown-chart.test.tsx
  git commit -m "feat: add RiskSummaryCard and underwater DrawdownChart"
  ```

---

### Task 4: `RiskContributionChart` and `CorrelationMatrix`

**Files:**

- Create: `src/components/attribution/risk-contribution-chart.tsx`
- Create: `src/components/attribution/risk-contribution-chart.test.tsx`
- Create: `src/components/attribution/correlation-matrix.tsx`
- Create: `src/components/attribution/correlation-matrix.test.tsx`

**Interfaces:**

- Consumes: `RiskRow`, `CorrelationMatrixData` from `../../lib/attribution/risk`; `niceAxis`, `clampZero`, `fmtPct`, `fmtUnsignedPct` from `../../lib/format`
- Produces:
  - `export function RiskContributionChart({ rows, unit, onUnitChange }: { rows: RiskRow[]; unit?: 'share' | 'vol'; onUnitChange?: (u: 'share' | 'vol') => void }): JSX.Element`
  - `export function CorrelationMatrix({ matrix, riskRows }: { matrix: CorrelationMatrixData; riskRows: RiskRow[] }): JSX.Element`

- [ ] **Step 1: Write failing tests for `RiskContributionChart` and `CorrelationMatrix`**

  In `risk-contribution-chart.test.tsx`:
  - `it('renders Risk share (%) bars alongside Avg weight (%) Scatter dot and filters legend/tooltip scatter internals')`: verify `bar-chart`/`composed-chart` data contains both `risk` and `weight`, legend order omits `none` entries, and X-axis handles negative hedge values.
  - `it('toggles between % share and vol pp modes and hides weight dot in vol pp mode')`.
  - `it('collapses portfolios with > 12 active rows to Top 6 / Bottom 6 + Other (k) and expands on Show all')`.
  - `it('filters out zero-risk-share rows (e.g. base cash) and shows empty message if none remain')`.

  In `correlation-matrix.test.tsx`:
  - `it('renders symmetric heatmap table with diagonal 1.00, signed correlations, and – for null (zero-variance) pairs')`.
  - `it('caps matrix to top 12 items by |riskSharePct| and displays a note when truncated')`.
  - `it('exposes accessible tooltip text with both labels and correlation value')`.
  - `it('never uses color-mix() in inline styles (sandbox browser floor)')`: assert no cell style string contains `color-mix`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `pnpm vitest run src/components/attribution/risk-contribution-chart.test.tsx src/components/attribution/correlation-matrix.test.tsx`
  Expected: FAIL with missing module errors.

- [ ] **Step 3: Implement `risk-contribution-chart.tsx` and `correlation-matrix.tsx`**

  - **`RiskContributionChart`** (follows `ContributionChart`'s `ResizeObserver`, `interval={0}`, `FilteredLegendContent`, `FilteredTooltipContent`, `COLLAPSE_THRESHOLD = 12`, `TOP_BOTTOM_COUNT = 6`, `isAnimationActive={false}`):
    - Toggle buttons (`aria-label="Risk chart unit"`): `% share` (`'share'`) and `Vol (pp)` (`'vol'`).
    - In `'share'` mode: `Bar` for `riskSharePct` (`var(--chart-1)`) + `Scatter` dot for `averageWeightPct` (`var(--foreground)`) so risk-vs-weight imbalance is visually unmistakable.
    - In `'vol'` mode: `Bar` for `volContributionPp` (`var(--chart-1)`) with X-axis labelled in `pp` (no weight dot, different unit).
    - Negative bars use `var(--chart-2)` or same diverging `stackOffset="sign"` with `ReferenceLine x={0}` (single series per bar — diverging left of `0` for hedges!).
    - Collapse rule: keep rows sorted by active metric descending; when `> 12`, show top 6 + bottom 6 + summed `Other (k)` row with `Show all (N)` / `Show top & bottom` toggle.
  - **`CorrelationMatrix`**:
    - Select up to `MAX_MATRIX_ITEMS = 12` indices ordered by descending `Math.abs(riskRow.riskSharePct ?? 0)` (tie-break by `label`); if `matrix.keys.length > 12`, render note `"Showing top 12 of ${matrix.keys.length} items by risk share."`.
    - Exclude items whose off-diagonal and diagonal are all `null`? Keep them visible with `–` if they are in the top 12; actually sort zero-variance (`null` diagonal) after active items so they don't consume top-12 slots!
    - Heatmap cell styling (Chrome 107 / Firefox 104 / Safari 16 safe, light/dark theme safe): `<td className="relative ...">` containing `<span aria-hidden="true" className={v >= 0 ? 'pointer-events-none absolute inset-0 bg-destructive' : 'pointer-events-none absolute inset-0 bg-success'} style={{ opacity: Math.min(0.45, Math.abs(v) * 0.45) }} />` for off-diagonal cells (higher positive correlation = warmer/more concentrated risk; negative = greener/hedging), subtle `bg-muted` on diagonal `1.00`, and `text-muted-foreground` `–` on `null` cells.
    - Each populated cell renders a keyboard-focusable `<Tooltip>` button (`className="relative z-[1] ..."`) showing `${rowLabel} vs ${colLabel}: ${formatted}`.
    - Wrap in `overflow-x-auto` with sticky left label column, plus a compact color legend (`−1.0 hedge` · `0.0 uncorrelated` · `+1.0 moves together`).

- [ ] **Step 4: Run tests to verify they pass**

  Run: `pnpm vitest run src/components/attribution/risk-contribution-chart.test.tsx src/components/attribution/correlation-matrix.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src/components/attribution/risk-contribution-chart.tsx src/components/attribution/risk-contribution-chart.test.tsx src/components/attribution/correlation-matrix.tsx src/components/attribution/correlation-matrix.test.tsx
  git commit -m "feat: add RiskContributionChart and theme-safe CorrelationMatrix"
  ```

---

### Task 5: `RiskView` container and `AttributionPage` integration

**Files:**

- Create: `src/components/attribution/risk-view.tsx`
- Create: `src/components/attribution/risk-view.test.tsx`
- Modify: `src/pages/attribution-page.tsx`
- Modify: `src/pages/attribution-page.test.tsx`

**Interfaces:**

- Consumes:
  - `computeRiskReport`, `MIN_RISK_DAYS` from `../../lib/attribution/risk`
  - `RollupRow`, `GroupBy` from `../../lib/attribution/rollup`
  - `PortfolioDailyPoint` from `../../lib/attribution/types`
  - `RiskSummaryCard`, `DrawdownChart`, `RiskContributionChart`, `CorrelationMatrix`
- Produces:
  - `export function RiskView({ portfolioDaily, rollupRows, groupBy, start, end }: { portfolioDaily: PortfolioDailyPoint[]; rollupRows: RollupRow[]; groupBy: GroupBy; start: string; end: string }): JSX.Element`
  - `Prefs.viewMode: 'attribution' | 'risk'` (default `'attribution'`) in `src/pages/attribution-page.tsx`

- [ ] **Step 1: Write failing tests in `risk-view.test.tsx` and `attribution-page.test.tsx`**

  In `risk-view.test.tsx`:
  - `it('shows an info alert when fewer than 5 active days exist and still renders DrawdownChart if >= 2 points')`.
  - `it('renders RiskSummaryCard, DrawdownChart, RiskContributionChart, CorrelationMatrix, and sortable RiskTable with footer totals matching portfolio volatility and 100% risk share')`.
  - `it('sorts RiskTable columns ascending/descending with nulls pinned to the bottom')`.

  In `attribution-page.test.tsx`:
  - `it('switches between Attribution and Risk views and persists viewMode in ui.prefs')`.
  - `it('defaults to Attribution view when viewMode is missing or invalid in saved prefs')`.
  - `it('clears HoldingDrawer selection when switching to Risk view and updates risk breakdown when Group by changes')`.
  - `it('renders Risk view cleanly with no monetary masks or leaks when balances are hidden')`.

- [ ] **Step 2: Run tests to verify they fail**

  Run: `pnpm vitest run src/components/attribution/risk-view.test.tsx src/pages/attribution-page.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement `risk-view.tsx` and wire into `attribution-page.tsx`**

  - **`RiskView`**:
    - Memoize `riskReport = useMemo(() => computeRiskReport({ portfolioDaily, groups }), [portfolioDaily, groups])` mapping `rollupRows` to `RiskGroupInput` (`averageWeightPct: r.averageWeightPct?.toNumber() ?? null`).
    - When `!riskReport.hasEnoughData`, render `<Alert variant="default">` explaining `"Need at least ${MIN_RISK_DAYS} active days to compute volatility, risk attribution, and correlations (${riskReport.obsCount} available)."` and still show `DrawdownChart` if `riskReport.drawdownSeries.length >= 2`.
    - When `riskReport.hasEnoughData`, render:
      1. `RiskSummaryCard`
      2. `Card` containing `DrawdownChart` (`Underwater drawdown`)
      3. `Card` containing `RiskContributionChart` (`Risk contribution`)
      4. `Card` containing `CorrelationMatrix` (`Correlation matrix`)
      5. `Card` containing sortable `RiskTable` with 6 columns: `Holding` (or dynamic group label: `Holding` / `Currency` / `Account` / `Account group` / `Asset type`), `Avg weight`, `Risk share`, `Vol contribution`, `Standalone vol`, `Risk − weight` (default sort: `riskSharePct` desc, nulls pinned bottom). Footer totals row: `Avg weight = 100.00%` (when positive), `Risk share = 100.00%` (when `annualizedVolatilityPct > 0`), `Vol contribution = annualizedVolatilityPct` (pp), `Standalone vol = sumStandaloneVolPct` (pp), `Risk − weight = 0.00%`.
  - **`AttributionPage`**:
    - Add `type ViewMode = 'attribution' | 'risk'`, `isViewMode`, `REPORT_VIEWS`, `viewMode: ViewMode` on `Prefs` (`DEFAULT_PREFS.viewMode = 'attribution'`), and parse it in `parsePrefs`.
    - Add `<AnimatedToggleGroup aria-label="Report view" items={REPORT_VIEWS} value={viewMode} onValueChange={(next) => savePrefs({ viewMode: next })} size="sm" />` cleanly at the start of the top controls bar (before Period toggle) OR right under `PageHeader` so horizontal scrolling on Period stays uncluttered.
    - When `savePrefs` switches `viewMode`, clear `selection` (already happens for any key !== `'chartView'` on line 246!).
    - Inside `{data && (...)}`: keep all alerts (`unreconciled`, `gapLines`, `approximateAccounts`, `notices`) above both views; when `viewMode === 'risk'`, render `<RiskView portfolioDaily={data.result.daily} rollupRows={rollupRows} groupBy={groupBy} start={data.input.start} end={data.input.end} />` instead of `SummaryCard`, Chart Card, Table Card, and `HoldingDrawer`.

- [ ] **Step 4: Run tests to verify they pass**

  Run: `pnpm vitest run src/components/attribution/risk-view.test.tsx src/pages/attribution-page.test.tsx`
  Expected: PASS.

- [ ] **Step 5: Commit**

  ```bash
  git add src/components/attribution/risk-view.tsx src/components/attribution/risk-view.test.tsx src/pages/attribution-page.tsx src/pages/attribution-page.test.tsx
  git commit -m "feat: integrate Risk view toggle into AttributionPage"
  ```

---

### Task 6: E2E test & full verification

**Files:**

- Modify: `e2e/portfolio-insights.spec.ts`

**Interfaces:**

- Consumes: built bundle `dist/addon.js` loaded by `.agents/skills/update-screenshot/preview/`

- [ ] **Step 1: Add Playwright E2E test for the Risk view in `e2e/portfolio-insights.spec.ts`**

  Add `test('switches to Risk view and renders drawdown, risk contribution, correlation matrix, and table with zero errors', async ({ page }) => { ... })`:
  - Assert zero `pageerror` / `console.error`.
  - Load `/`, wait for `Return breakdown`.
  - Click `Risk` in `getByRole('radiogroup', { name: 'Report view' })`.
  - Assert `Annualized vol`, `Max drawdown`, `Underwater drawdown`, `Risk contribution`, and `Correlation matrix` headings/labels are visible.
  - Assert rendered `.recharts-area` (drawdown chart) and `.recharts-bar-rectangle` (risk contribution bars) counts are `> 0`.
  - Assert `body` text contains no `NaN` or `undefined`.
  - Switch back to `Attribution` and verify `Return breakdown` is visible again.

- [ ] **Step 2: Run full quality gates**

  Run in order:
  1. `pnpm type-check`
  2. `pnpm lint`
  3. `pnpm format:check`
  4. `pnpm test:coverage` (verify global `90/85/90/90` and `src/lib/attribution/**.ts` `95/90/95/95`)
  5. `pnpm bundle && pnpm run verify:bundle`
  6. `pnpm test:e2e`

  Expected: every command exits 0.

- [ ] **Step 3: Commit**

  ```bash
  git add e2e/portfolio-insights.spec.ts
  git commit -m "test: add E2E coverage for Risk report view"
  ```

---

## Self-Review Notes

- **Spec / user request coverage:** Correlation heatmap (`CorrelationMatrix`), Euler risk attribution alongside average weight (`risk.ts` + `RiskContributionChart` + `RiskTable`), underwater drawdown with recovery stats & tail risk (`DrawdownChart` + `RiskSummaryCard`), and seamless integration across all 5 `Group by` modes (`rollup.ts` + `RiskView` + `AttributionPage`).
- **Constraints honored:** Zero new manifest permissions, zero new dependencies, zero `color-mix()` (uses opacity overlay `<span className="bg-success|bg-destructive" style={{ opacity }} />`), zero financial data in `ui.prefs`, `Attribution` remains default view preserving existing E2E tests.
- **Type consistency:** `RiskRow`, `RiskGroupInput`, `DrawdownPoint`, `CorrelationMatrixData`, `RiskReport`, `ANNUALIZATION_DAYS`, `MIN_RISK_DAYS`, `MIN_VAR_DAYS`, and `RollupRow.daily` match identically across Tasks 1–5.
- **Review Focus coverage:** All 5 failure modes map directly to dedicated unit/integration tests in Tasks 1, 2, 3, 4, and 5.
