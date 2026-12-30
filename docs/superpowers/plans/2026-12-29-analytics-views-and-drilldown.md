# Analytics Views, Rollups & Holding Drill-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decompose `attribution-page.tsx` into focused components and add cumulative attribution over time, Group-by rollups (`Holding`, `Currency`, `Account`, `Account group`, `Asset type`), richer Summary metrics (IRR, annualized returns, risk, single-currency headline, opening date clarity), standalone return & average weight columns, gross income vs. fees/taxes breakdown, and a Holding drill-down drawer (`Sheet`) — with zero new manifest permissions.

**Architecture:** Extract pure formatting helpers into `src/lib/format.ts` and pure rollup/partition logic into `src/lib/attribution/rollup.ts` (reusing `attribute()` for account-level partitions so inter-account transfers stay exact). Present analytics via focused components under `src/components/attribution/`, orchestrated by `src/pages/attribution-page.tsx`.

**Tech Stack:** React 19, TypeScript 5.9, `@wealthfolio/ui` (`Sheet`, `Badge`, `Tooltip`), `@wealthfolio/ui/chart` (`ComposedChart`, `Area`, `Line`), `decimal.js`, Vitest 5.0 + Testing Library.

**Spec:** Conversation roadmap (2026-12-29) — no separate spec doc; decisions pinned in this plan. Depends on [2026-12-29-engine-parity-and-performance.md](./2026-12-29-engine-parity-and-performance.md).

## Global Constraints

- Wealthfolio 3.9 sandbox target: Chrome/Edge 107, Firefox 104, Safari 16; no Web Workers, no `localStorage`, no direct `fetch`, no CSS files shipped (Tailwind classes styled by host).
- Host-provided externals stay in sync across `package.json` `peerDependencies`, `manifest.json` `hostDependencies`, and `vite.config.ts` `hostProvidedDependencies` (verified by `src/addon.contract.test.ts` and `pnpm run verify:bundle`).
- Every permission in `manifest.json` must be a valid non-baseline entry in `PERMISSION_CATEGORIES` from `@wealthfolio/addon-sdk/permissions` with a non-empty `purpose`. This plan adds **no** new permissions.
- Pure attribution engine (`src/lib/attribution/**`) has zero `@wealthfolio/addon-sdk` runtime imports and uses `decimal.js` for all money maths.
- Strict reconciliation invariant: per-line `|residual| <= 0.01` and portfolio-total `|residual| <= 0.01`; failures are always surfaced in UI.
- Coverage gates (`pnpm test:coverage`): global lines >= 90%, branches >= 85%, functions >= 90%, statements >= 90%; `src/lib/attribution/**.ts`: lines >= 95%, branches >= 90%, functions >= 95%, statements >= 95%.
- Quality gates: `pnpm type-check`, `pnpm lint`, `pnpm format:check`, `pnpm test:coverage`, `pnpm bundle && pnpm run verify:bundle`.
- `src/test/mocks/wealthfolio-ui.tsx` and `src/test/mocks/wealthfolio-ui-chart.tsx` alias `@wealthfolio/ui` and `@wealthfolio/ui/chart` in Vitest — any newly imported UI/chart symbol must be exported there too.

## Review Focus

1. Grouping by `Account` or `Account group` when the same asset (`VOO`) and same cash currency (`USD`) are held across two accounts (with a same-day inter-account transfer) must keep `sum(group.contributionPp) === portfolio.total.contributionPp` and exact reconciliation. (Pinned in Task 2.)
2. Portfolio with 100% base-currency holdings (no foreign exposure) must display a total-return headline in `SummaryCard` instead of `"Currency moves contributed 0.00% this period."`, and `Currency` grouping must show one base-currency row with `–` for FX. (Pinned in Task 2 & Task 3.)
3. Short position or zero-average-capital intraday trade must display `–` for standalone return and average weight (when total average capital <= 0) without inverting signs or throwing. (Pinned in Task 6.)
4. Opening `HoldingDrawer` on a `Cash EUR` row vs. an asset row (and closing via Escape or close button) must handle `startPrice: null` / `endPrice: null` cleanly without rendering `NaN`. (Pinned in Task 5.)
5. Single-day range (`start === end`, `daily.length === 1`) in `CumulativeChart` must render gracefully without `NaN` axis domains. (Pinned in Task 4.)

## File Structure

| File                                                            | Responsibility                                                                                                                                                                          |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/format.ts` (create)                                    | Formatting/tone helpers (`fmtPct` using `−`, `displayNum`, `signClass`, `toneClass`, `ppToneClass`, `rateOn`, `fxMoveLabel`, `buildFxMoveMap`, `priceMoveLabel`, `niceAxis`).           |
| `src/lib/format.test.ts` (create)                               | Unit tests for formatting helpers and memoizable FX move lookup.                                                                                                                        |
| `src/lib/attribution/rollup.ts` (create)                        | Pure `GroupBy`, `RollupRow`, `buildRollup(...)` for `holding`, `currency`, `assetType`, `account`, and `accountGroup`.                                                                  |
| `src/lib/attribution/rollup.test.ts` (create)                   | Unit tests for all 5 group modes including cross-account transfer reconciliation (Review Focus #1 & #2).                                                                                |
| `src/components/attribution/summary-card.tsx` (create)          | `SummaryCard` with single- vs. multi-currency headline, opening close date label, Income fee/tax tooltip, TWR/IRR/annualized/risk display.                                              |
| `src/components/attribution/summary-card.test.tsx` (create)     | Unit tests for `SummaryCard` (Review Focus #2).                                                                                                                                         |
| `src/components/attribution/cumulative-chart.tsx` (create)      | `CumulativeChart` using `ComposedChart` + `Area` + `Line` with `%` / base-currency toggle.                                                                                              |
| `src/components/attribution/cumulative-chart.test.tsx` (create) | Unit tests for `CumulativeChart` (Review Focus #5).                                                                                                                                     |
| `src/components/attribution/holding-drawer.tsx` (create)        | `HoldingDrawer` (`Sheet`) with price/FX move, mini cumulative chart, period activities table, and inline Re-sync button.                                                                |
| `src/components/attribution/holding-drawer.test.tsx` (create)   | Unit tests for `HoldingDrawer` (Review Focus #4).                                                                                                                                       |
| `src/test/mocks/wealthfolio-ui.tsx` (modify)                    | Export `Badge`, `Sheet`, `SheetContent`, `SheetHeader`, `SheetTitle`, `SheetDescription`.                                                                                               |
| `src/test/mocks/wealthfolio-ui-chart.tsx` (modify)              | Export `ComposedChart`, `Area`, `Line`.                                                                                                                                                 |
| `src/pages/attribution-page.tsx` (modify)                       | Orchestrate `SummaryCard`, Chart view toggle, `Group by` selector, enriched table columns, Income tooltip, `fullNames` subtitle, `Closed` badge, and `HoldingDrawer` (Review Focus #3). |
| `src/pages/attribution-page.test.tsx` (modify)                  | Integration tests for new views, rollups, columns, and drawer interactions.                                                                                                             |

---

### Task 1: Extract `src/lib/format.ts` and unify typography/tone helpers

**Files:**

- Create: `src/lib/format.ts`
- Create: `src/lib/format.test.ts`
- Modify: `src/pages/attribution-page.tsx:119-197`

**Interfaces:**

- Consumes: `Decimal` from `decimal.js`, `PricePoint` from `./attribution/types`.
- Produces (exported from `src/lib/format.ts`, and re-exported `fxMoveLabel`, `niceAxis` from `src/pages/attribution-page.tsx` so existing imports keep working):
  - `clampZero(n: number): number`
  - `fmtPct(n: number | null | undefined, empty?: string): string` (always replaces ASCII `'-'` with typographic minus `'−'`).
  - `displayNum(d: Decimal): number`
  - `signClass(d: Decimal): string`
  - `toneClass(d: Decimal, colored: boolean): string`
  - `ppToneClass(pp: Decimal | null | undefined): string`
  - `rateOn(points: PricePoint[] | undefined, day: string): Decimal | null`
  - `fxMoveLabel(fxToBase: Record<string, PricePoint[]>, currency: string, base: string, start: string, end: string): string | null`
  - `buildFxMoveMap(fxToBase: Record<string, PricePoint[]>, base: string, start: string, end: string): Record<string, string>` (sorts each currency's series once for memoization).
  - `priceMoveLabel(startPrice: Decimal | null, endPrice: Decimal | null, currency: string): string | null`
  - `niceAxis(min: number, max: number): { domain: [number, number]; ticks: number[]; decimals: number }`

- [ ] **Step 1: Write the failing test**

Create `src/lib/format.test.ts`:

```ts
import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { buildFxMoveMap, fmtPct, fxMoveLabel, niceAxis, priceMoveLabel, toneClass } from './format';

describe('format helpers', () => {
  it('formats percentages with typographic minus and clamps negative zero', () => {
    expect(fmtPct(-1.234)).toBe('−1.23%');
    expect(fmtPct(-0.001)).toBe('0.00%');
    expect(fmtPct(null, '–')).toBe('–');
  });

  it('builds memoized FX move map matching fxMoveLabel', () => {
    const fx = {
      JPY: [
        { date: '2026-01-10', value: 0.00612 },
        { date: '2025-12-31', value: 0.00675 },
      ],
    };
    const map = buildFxMoveMap(fx, 'USD', '2025-12-31', '2026-01-10');
    expect(map.JPY).toBe(fxMoveLabel(fx, 'JPY', 'USD', '2025-12-31', '2026-01-10'));
    expect(map.JPY).toContain('−9.33%');
  });

  it('formats local price moves and returns null when either end is missing', () => {
    expect(priceMoveLabel(new Decimal(100), new Decimal(110), 'USD')).toBe('USD 100.00 → 110.00 (+10.00%)');
    expect(priceMoveLabel(null, new Decimal(110), 'USD')).toBeNull();
    expect(priceMoveLabel(new Decimal(0), new Decimal(10), 'USD')).toBeNull();
  });

  it('mutes rounded zeros and keeps niceAxis tight', () => {
    expect(toneClass(new Decimal('-0.004'), true)).toBe('text-muted-foreground');
    expect(niceAxis(-0.5, 2.1).ticks[0]).toBeLessThanOrEqual(-0.5);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/lib/format.test.ts`
Expected: FAIL with module not found `./format`.

- [ ] **Step 3: Create `src/lib/format.ts` and import from `src/pages/attribution-page.tsx`**

Move the existing helpers verbatim from `src/pages/attribution-page.tsx:119-196` into `src/lib/format.ts`, normalize `'-'` → `'−'` inside `fmtPct`, add `buildFxMoveMap` and `priceMoveLabel` (using `Decimal` division `end.div(start).minus(1).times(100)`), and re-export `fxMoveLabel` and `niceAxis` from `src/pages/attribution-page.tsx`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/format.test.ts src/pages/attribution-page.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/format.ts src/lib/format.test.ts src/pages/attribution-page.tsx
git commit -m "refactor(ui): extract shared format and memoized FX move helpers"
```

---

### Task 2: Build pure `src/lib/attribution/rollup.ts`

**Files:**

- Create: `src/lib/attribution/rollup.ts`
- Create: `src/lib/attribution/rollup.test.ts`

**Interfaces:**

- Consumes: `attribute` from `./attribute`, `AttributionInput`, `AttributionResult`, `Components`, `Gap`, `LineResult` from `./types`.
- Produces:
  - `export const GROUP_BY_VALUES = ['holding', 'currency', 'account', 'accountGroup', 'assetType'] as const;`
  - `export type GroupBy = (typeof GROUP_BY_VALUES)[number];`
  - `export function isGroupBy(v: unknown): v is GroupBy`
  - `export interface RollupAccountMeta { id: string; name: string; group?: string | null; }`
  - `export interface RollupAssetMeta { instrumentType?: string | null; kind?: string | null; }`
  - `export interface RollupRow extends Components { key: string; label: string; kind: 'asset' | 'cash' | 'group'; id: string; currency: string; memberCount: number; averageCapital: Decimal; averageWeightPct: Decimal | null; standaloneReturnPct: Decimal | null; closed: boolean; gaps: Gap[]; line?: LineResult; }`
  - `export function buildRollup(params: { groupBy: GroupBy; input: AttributionInput; result: AttributionResult; accounts: RollupAccountMeta[]; assetMeta: Record<string, RollupAssetMeta>; nameOf: (line: LineResult) => string; }): RollupRow[]`
    - `'holding'`: 1:1 passthrough of `result.lines` with `line` attached and `memberCount: 1`.
    - `'currency'`: sum `result.lines` grouped by `line.currency`; `key = 'ccy:' + currency`, `label = currency`; `fx` is structurally non-applicable only when `currency === result.baseCurrency`.
    - `'assetType'`: sum `result.lines` grouped by `line.kind === 'cash' ? 'CASH' : (assetMeta[line.id]?.instrumentType || 'OTHER')`; readable labels (`CASH` → `'Cash'`, `EQUITY` → `'Equity'`, `ETF` → `'ETF'`, `OPTION` → `'Option'`, `FUTURE` → `'Future'`, `FUND` → `'Fund'`, `CRYPTO` → `'Crypto'`, else title-cased or `'Other'`).
    - `'account'` / `'accountGroup'`: partition `input.activities` by `a.accountId` (or `account.group?.trim() || 'Ungrouped'`), run `attribute({ ...input, activities: partition })` per partition, and compute `contributionPp`, `pricePp`, `fxPp`, `incomePp`, and `averageWeightPct` using the **portfolio's** `result.averageCapital` denominator (`null` when `<= 0`). Note: `externalFlows` on individual account partitions include inter-account transfers; each partition's `total.reconciled` must still hold.

- [ ] **Step 1: Write the failing test**

Create `src/lib/attribution/rollup.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { attribute } from './attribute';
import { buildRollup } from './rollup';
import type { AttributionInput } from './types';

describe('buildRollup', () => {
  it('groups duplicate asset and cash currency across two accounts with a same-day transfer and preserves contribution sums', () => {
    const input: AttributionInput = {
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-03',
      activities: [
        { date: '2026-01-01', accountId: 'a1', type: 'DEPOSIT', amount: '1000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a1', type: 'BUY', assetId: 'VOO', quantity: '5', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a2', type: 'DEPOSIT', amount: '1000', currency: 'USD' },
        { date: '2026-01-01', accountId: 'a2', type: 'BUY', assetId: 'VOO', quantity: '5', unitPrice: '100', currency: 'USD' },
        { date: '2026-01-02', accountId: 'a1', type: 'TRANSFER_OUT', amount: '200', currency: 'USD' },
        { date: '2026-01-02', accountId: 'a2', type: 'TRANSFER_IN', amount: '200', currency: 'USD' },
      ],
      quotes: {
        VOO: {
          currency: 'USD',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-02', value: 105 },
            { date: '2026-01-03', value: 110 },
          ],
        },
      },
      fxToBase: {},
    };
    const result = attribute(input);
    const byAcct = buildRollup({
      groupBy: 'account',
      input,
      result,
      accounts: [
        { id: 'a1', name: 'Taxable', group: 'Brokerage' },
        { id: 'a2', name: 'IRA', group: 'Retirement' },
      ],
      assetMeta: { VOO: { instrumentType: 'ETF' } },
      nameOf: (l) => l.id,
    });
    expect(byAcct).toHaveLength(2);
    for (const row of byAcct) expect(row.reconciled).toBe(true);
    const contribSum = byAcct.reduce((s, r) => s + r.contributionPp!.toNumber(), 0);
    expect(contribSum).toBeCloseTo(result.total.contributionPp!.toNumber(), 10);

    const byCcy = buildRollup({
      groupBy: 'currency',
      input,
      result,
      accounts: [],
      assetMeta: {},
      nameOf: (l) => l.id,
    });
    expect(byCcy).toHaveLength(1);
    expect(byCcy[0].label).toBe('USD');
    expect(byCcy[0].fxEffect.toNumber()).toBe(0);
    expect(byCcy[0].currency).toBe('USD');

    const byType = buildRollup({
      groupBy: 'assetType',
      input,
      result,
      accounts: [],
      assetMeta: { VOO: { instrumentType: 'ETF' } },
      nameOf: (l) => l.id,
    });
    expect(byType.map((r) => r.label).sort()).toEqual(['Cash', 'ETF']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/lib/attribution/rollup.test.ts`
Expected: FAIL with module not found `./rollup`.

- [ ] **Step 3: Implement `src/lib/attribution/rollup.ts`**

Keep zero SDK imports and use `decimal.js` for all sums and ratios. Reuse a helper `sumComponents(lines, portfolioAvgCap)` for `'currency'` and `'assetType'`. For `'account'` and `'accountGroup'`, filter `input.activities` cleanly, run `attribute(...)` on each non-empty partition, and re-scale `contributionPp`, `pricePp`, `fxPp`, `incomePp`, and `averageWeightPct` against `result.averageCapital`. Guard `averageCapital.lte(0)` → `null`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test src/lib/attribution/rollup.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/attribution/rollup.ts src/lib/attribution/rollup.test.ts
git commit -m "feat(engine): add pure rollup module for currency, asset type, account, and group views"
```

---

### Task 3: Extend UI/chart test mocks and build `SummaryCard`

**Files:**

- Modify: `src/test/mocks/wealthfolio-ui.tsx`
- Modify: `src/test/mocks/wealthfolio-ui-chart.tsx`
- Create: `src/components/attribution/summary-card.tsx`
- Create: `src/components/attribution/summary-card.test.tsx`

**Interfaces:**

- Consumes: `Components` from `../../lib/attribution/types`, `PerformanceMetricsSummary` from `../../lib/load`, formatting helpers from `../../lib/format`.
- Produces:
  - Mocks in `wealthfolio-ui.tsx`: `Badge`, `Sheet`, `SheetContent`, `SheetHeader`, `SheetTitle`, `SheetDescription` (note: `Sheet` renders children only when `open !== false`, and calls `onOpenChange(false)` on Escape keydown or close button click).
  - Mocks in `wealthfolio-ui-chart.tsx`: `ComposedChart`, `Area`, `Line`.
  - `export function SummaryCard(props: { total: Components; averageCapital: Decimal; hasForeignExposure: boolean; performance: PerformanceMetricsSummary | null; signed: Intl.NumberFormat; start: string; end: string; maskMoney?: boolean; }): JSX.Element`
    - Headline:
      - When `averageCapital.lt(0)`: negative-capital message (preserve existing wording).
      - When `averageCapital.isZero()`: no-capital message (preserve existing wording).
      - When `!hasForeignExposure`: `Total return was ${fmtPct(total.contributionPp?.toNumber())} this period.`
      - Else: `Currency moves contributed ${fmtPct(total.fxPp?.toNumber())} this period.`
    - Opening date label: `Close of ${start} → ${end}` with a tooltip explaining that `start` is the closing valuation snapshot before the first counted day.
    - Breakdown strip (`Price`, `FX`, `Income`): `Income` wraps in a tooltip showing `Gross income` (`total.grossIncome`) and `Fees & taxes` (`total.feesAndTaxes`) whenever `!total.feesAndTaxes.isZero()`.
    - Total gain uses `toneClass(total.gain, true)` (muted when rounded zero).
    - Metrics row shows `Simple return on average capital`, `Wealthfolio TWR`, `IRR` (when `performance?.irr != null`), annualized TWR / annualized IRR (when `diffDays(start, end) > 365` and non-null), and a `Risk` tooltip showing `volatility` and `maxDrawdown` (with `peakDate → troughDate`) when present.
    - When `maskMoney === true`, monetary values display `'••••'` while all `%` figures stay visible.

- [ ] **Step 1: Write the failing test**

Create `src/components/attribution/summary-card.test.tsx`:

```tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { SummaryCard } from './summary-card';

const D = (n: number) => new Decimal(n);
const signed = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', signDisplay: 'exceptZero' });
const baseTotal = {
  startValue: D(1000),
  endValue: D(1100),
  netFlows: D(0),
  income: D(15),
  grossIncome: D(20),
  feesAndTaxes: D(-5),
  priceEffect: D(85),
  fxEffect: D(0),
  gain: D(100),
  contributionPp: D(10),
  pricePp: D(8.5),
  fxPp: D(0),
  incomePp: D(1.5),
  residual: D(0),
  reconciled: true,
};

describe('SummaryCard', () => {
  it('adapts headline for single-currency portfolios and shows close-of opening date', () => {
    render(
      <SummaryCard
        total={baseTotal}
        averageCapital={D(1000)}
        hasForeignExposure={false}
        performance={{
          twr: 0.1,
          annualizedTwr: 0.08,
          irr: 0.09,
          annualizedIrr: 0.07,
          volatility: 0.12,
          maxDrawdown: -0.05,
          peakDate: '2025-02-01',
          troughDate: '2025-03-01',
          recoveryDate: null,
        }}
        signed={signed}
        start="2024-12-31"
        end="2026-06-30"
      />,
    );
    expect(screen.getByText(/Total return was \+10\.00% this period\./)).toBeInTheDocument();
    expect(screen.queryByText(/Currency moves contributed/)).not.toBeInTheDocument();
    expect(screen.getByText(/Close of 2024-12-31 → 2026-06-30/)).toBeInTheDocument();
    expect(screen.getByText(/Annualized TWR/)).toBeInTheDocument();
    expect(screen.getByText(/IRR/)).toBeInTheDocument();
    expect(screen.getByText(/Gross income/)).toBeInTheDocument();
    expect(screen.getByText(/Fees & taxes/)).toBeInTheDocument();
    expect(screen.getByText(/Max drawdown/)).toBeInTheDocument();
  });

  it('masks currency amounts while preserving percentages when maskMoney is true', () => {
    render(
      <SummaryCard
        total={baseTotal}
        averageCapital={D(1000)}
        hasForeignExposure={true}
        performance={null}
        signed={signed}
        start="2026-01-01"
        end="2026-02-01"
        maskMoney={true}
      />,
    );
    expect(screen.getByText(/Currency moves contributed 0\.00% this period\./)).toBeInTheDocument();
    expect(screen.getAllByText('••••').length).toBeGreaterThanOrEqual(4);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/components/attribution/summary-card.test.tsx`
Expected: FAIL with module not found `./summary-card`.

- [ ] **Step 3: Update mocks and implement `SummaryCard`**

Update `src/test/mocks/wealthfolio-ui.tsx` (`Badge`, `Sheet*`) and `src/test/mocks/wealthfolio-ui-chart.tsx` (`ComposedChart`, `Area`, `Line`), then implement `src/components/attribution/summary-card.tsx`. Note: `diffDays` from `../../lib/attribution/series` is pure and checks `> 365`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test src/components/attribution/summary-card.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/test/mocks/wealthfolio-ui.tsx src/test/mocks/wealthfolio-ui-chart.tsx src/components/attribution/summary-card.tsx src/components/attribution/summary-card.test.tsx
git commit -m "feat(ui): add SummaryCard with single-currency headline, IRR/annualized/risk, and fee/tax tooltip"
```

---

### Task 4: Build `CumulativeChart` component

**Files:**

- Create: `src/components/attribution/cumulative-chart.tsx`
- Create: `src/components/attribution/cumulative-chart.test.tsx`

**Interfaces:**

- Consumes: `DailyPoint` from `../../lib/attribution/types`, `niceAxis`, `clampZero` from `../../lib/format`, `ComposedChart`, `Area`, `Line`, `CartesianGrid`, `ChartContainer`, `ChartLegend`, `ChartLegendContent`, `ChartTooltip`, `ChartTooltipContent`, `ReferenceLine`, `XAxis`, `YAxis` from `@wealthfolio/ui/chart`.
- Produces:
  - `export function CumulativeChart(props: { daily: DailyPoint[]; baseCurrency: string; averageCapital: Decimal; unit?: 'pp' | 'ccy'; onUnitChange?: (u: 'pp' | 'ccy') => void; height?: number; compact?: boolean; maskMoney?: boolean; }): JSX.Element`
    - When `averageCapital.lte(0)`, forces `'ccy'` unit (and disables `'pp'` toggle) so negative/zero capital never inverts signs.
    - When `maskMoney === true` and `unit === 'ccy'`, masks tooltip values as `'••••'` and hides currency numbers on the Y axis.
    - When `daily.length <= 1`, computes a valid non-NaN axis domain (`niceAxis(lo, hi)`) and renders cleanly.
    - Legend order: `Price`, `FX`, `Income`, `Net gain`.

- [ ] **Step 1: Write the failing test**

Create `src/components/attribution/cumulative-chart.test.tsx`:

```tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { CumulativeChart } from './cumulative-chart';

const D = (n: number) => new Decimal(n);

describe('CumulativeChart', () => {
  it('renders a single-day series without NaN axis domains', () => {
    render(
      <CumulativeChart
        daily={[{ date: '2026-01-05', priceEffect: D(0), fxEffect: D(0), income: D(0), gain: D(0), value: D(1000) }]}
        baseCurrency="USD"
        averageCapital={D(1000)}
      />,
    );
    const axis = screen.getByTestId('x-axis-sample').dataset.domain ?? '';
    expect(axis).not.toContain('NaN');
  });

  it('converts series to percentage points when unit is pp and falls back to currency when averageCapital <= 0', () => {
    const daily = [
      { date: '2026-01-01', priceEffect: D(0), fxEffect: D(0), income: D(0), gain: D(0), value: D(1000) },
      { date: '2026-01-02', priceEffect: D(50), fxEffect: D(10), income: D(5), gain: D(65), value: D(1065) },
    ];
    const { rerender } = render(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(1000)} unit="pp" />);
    const parsed = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(parsed[1].gain).toBeCloseTo(6.5, 6);

    rerender(<CumulativeChart daily={daily} baseCurrency="USD" averageCapital={D(0)} unit="pp" />);
    const fallback = JSON.parse(screen.getByTestId('composed-chart').dataset.chartData!);
    expect(fallback[1].gain).toBe(65);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/components/attribution/cumulative-chart.test.tsx`
Expected: FAIL with module not found `./cumulative-chart`.

- [ ] **Step 3: Implement `src/components/attribution/cumulative-chart.tsx`**

Use `ComposedChart` with stacked `Area` series for `price`, `fx`, `income` (`var(--chart-1)`, `var(--chart-2)`, `var(--chart-3)`) and a crisp `Line` for `gain` (`var(--foreground)`). Include `data-testid="composed-chart"` in the chart mock so tests can inspect the computed dataset cleanly.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test src/components/attribution/cumulative-chart.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/attribution/cumulative-chart.tsx src/components/attribution/cumulative-chart.test.tsx src/test/mocks/wealthfolio-ui-chart.tsx
git commit -m "feat(ui): add CumulativeChart for daily Price/FX/Income attribution"
```

---

### Task 5: Build `HoldingDrawer` component

**Files:**

- Create: `src/components/attribution/holding-drawer.tsx`
- Create: `src/components/attribution/holding-drawer.test.tsx`

**Interfaces:**

- Consumes: `EngineActivity`, `LineResult` from `../../lib/attribution/types`, `CumulativeChart`, `Sheet*` from `@wealthfolio/ui`, `priceMoveLabel`, `fmtPct`, `toneClass` from `../../lib/format`.
- Produces:
  - `export function HoldingDrawer(props: { line: LineResult | null; name: string; fullName?: string; baseCurrency: string; averageCapital: Decimal; start: string; end: string; fxMove: string | null; activities: EngineActivity[]; resyncPending?: boolean; onResync?: (assetId: string) => void; onClose: () => void; maskMoney?: boolean; }): JSX.Element`
    - When `line === null`, `Sheet` is closed (`open={false}`).
    - Displays header (`name`, optional muted `fullName`, currency badge, `Closed` badge when `line.closed`).
    - Summary stats grid: Local price move (`priceMoveLabel(line.startPrice, line.endPrice, line.currency)` — omitted cleanly on cash lines where prices are `null`), FX move (`fxMove`), Average weight (`fmtPct(line.averageWeightPct?.toNumber(), '–')`), Standalone return (`fmtPct(line.standaloneReturnPct?.toNumber(), '–')`), Gross income & Fees/taxes.
    - Embedded `<CumulativeChart daily={line.daily} ... compact height={200} />`.
    - Filtered period activities table (`a.date > start && a.date <= end`, matching `line.kind === 'asset' ? a.assetId === line.id : (!a.assetId && a.currency === line.id)`).
    - Inline `Re-sync prices` button when `line.kind === 'asset' && line.gaps.length > 0 && onResync`.

- [ ] **Step 1: Write the failing test**

Create `src/components/attribution/holding-drawer.test.tsx`:

```tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import type { LineResult } from '../../lib/attribution/types';
import { HoldingDrawer } from './holding-drawer';

const D = (n: number) => new Decimal(n);
const makeLine = (over: Partial<LineResult>): LineResult => ({
  key: 'cash:EUR',
  kind: 'cash',
  id: 'EUR',
  currency: 'EUR',
  gaps: [],
  startValue: D(1000),
  endValue: D(1050),
  netFlows: D(0),
  income: D(0),
  grossIncome: D(0),
  feesAndTaxes: D(0),
  priceEffect: D(0),
  fxEffect: D(50),
  gain: D(50),
  contributionPp: D(5),
  pricePp: D(0),
  fxPp: D(5),
  incomePp: D(0),
  residual: D(0),
  reconciled: true,
  averageCapital: D(1000),
  averageWeightPct: D(50),
  standaloneReturnPct: D(5),
  startPrice: null,
  endPrice: null,
  closed: false,
  daily: [{ date: '2026-01-01', priceEffect: D(0), fxEffect: D(0), income: D(0), gain: D(0), value: D(1000) }],
  ...over,
});

describe('HoldingDrawer', () => {
  it('handles Cash EUR rows with null prices without rendering NaN and closes on Escape', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <HoldingDrawer
        line={makeLine({})}
        name="Cash EUR"
        baseCurrency="USD"
        averageCapital={D(2000)}
        start="2026-01-01"
        end="2026-01-10"
        fxMove="EUR / USD: 1.05 → 1.10 (+4.76%)"
        activities={[]}
        onClose={onClose}
      />,
    );
    expect(screen.getByText('Cash EUR')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('NaN');
    expect(screen.getByText(/EUR \/ USD/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('shows period activities, local price move, and Re-sync prices button for gapped assets', async () => {
    const user = userEvent.setup();
    const onResync = vi.fn();
    render(
      <HoldingDrawer
        line={makeLine({
          key: 'asset:AAPL',
          kind: 'asset',
          id: 'AAPL',
          currency: 'USD',
          startPrice: D(100),
          endPrice: D(110),
          gaps: [{ from: '2026-01-02', to: '2026-01-09', days: 7 }],
        })}
        name="AAPL"
        fullName="Apple Inc."
        baseCurrency="USD"
        averageCapital={D(2000)}
        start="2026-01-01"
        end="2026-01-10"
        fxMove={null}
        activities={[
          { date: '2026-01-01', type: 'BUY', assetId: 'AAPL', quantity: '10', unitPrice: '100', currency: 'USD' }, // before period start: excluded
          { date: '2026-01-05', type: 'DIVIDEND', assetId: 'AAPL', amount: '25', currency: 'USD' },
        ]}
        onResync={onResync}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('Apple Inc.')).toBeInTheDocument();
    expect(screen.getByText(/USD 100\.00 → 110\.00/)).toBeInTheDocument();
    expect(screen.getByText('DIVIDEND')).toBeInTheDocument();
    expect(screen.queryByText('BUY')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Re-sync prices' }));
    expect(onResync).toHaveBeenCalledWith('AAPL');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/components/attribution/holding-drawer.test.tsx`
Expected: FAIL with module not found `./holding-drawer`.

- [ ] **Step 3: Implement `src/components/attribution/holding-drawer.tsx`**

Use `Sheet`, `SheetContent`, `SheetHeader`, `SheetTitle`, `SheetDescription`, `Badge`, `Button`, and `Table*` from `@wealthfolio/ui` plus `CumulativeChart`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test src/components/attribution/holding-drawer.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/attribution/holding-drawer.tsx src/components/attribution/holding-drawer.test.tsx
git commit -m "feat(ui): add HoldingDrawer drill-down sheet with mini chart and period activities"
```

---

### Task 6: Wire `SummaryCard`, `CumulativeChart`, `Group by`, new columns & `HoldingDrawer` into `AttributionPage`

**Files:**

- Modify: `src/pages/attribution-page.tsx`
- Modify: `src/pages/attribution-page.test.tsx`

**Interfaces:**

- Consumes: `SummaryCard`, `CumulativeChart`, `HoldingDrawer`, `buildRollup`, `GroupBy`, `isGroupBy`, `buildFxMoveMap`.
- Produces:
  - `Prefs` extended with `groupBy: GroupBy` (default `'holding'`) and `chartView: 'bars' | 'cumulative'` (default `'bars'`).
  - `COLUMNS` extended with `averageWeightPct` (`Avg weight`) and `standaloneReturnPct` (`Return`).
  - `Income` cell displays a tooltip with `Gross income` / `Fees & taxes` whenever `!row.feesAndTaxes.isZero()`.
  - Asset rows show a subtle `fullNames[row.id]` subtitle/title when present and a `Closed` `Badge` when `row.closed`.
  - Clicking a `'holding'` row (or pressing Enter/Space on the holding button) opens `HoldingDrawer`.
  - Chart card includes an `AnimatedToggleGroup` switching between `By holding` (`ContributionChart`) and `Over time` (`CumulativeChart`).

- [ ] **Step 1: Write failing integration tests in `src/pages/attribution-page.test.tsx`**

Add tests asserting:

1. Switching `Group by` to `Currency` merges `LONG` and `Cash USD` into one `USD` row and persists `groupBy: 'currency'` via `storage.set`.
2. Switching chart view to `Over time` renders `CumulativeChart` (`data-testid="composed-chart"`).
3. Clicking a holding row opens `HoldingDrawer` showing its full name and closes via Escape.
4. A short or zero-average-capital holding displays `–` in both `Return` and `Avg weight` (when portfolio capital `<= 0`) without inverting signs.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/pages/attribution-page.test.tsx`
Expected: FAIL because `Group by`, `Over time`, `Avg weight`, `Return`, and `HoldingDrawer` are not wired yet.

- [ ] **Step 3: Wire everything into `src/pages/attribution-page.tsx`**

- Memoize `fxMoveMap = useMemo(() => (data ? buildFxMoveMap(data.input.fxToBase, ccy, data.input.start, data.input.end) : {}), [data, ccy])`.
- Compute `rollupRows = useMemo(() => buildRollup(...), [...])`.
- Replace inline `Summary` with `<SummaryCard ... />` using `hasForeignExposure = data.result.lines.some((l) => l.currency !== ccy)` and `performance = data.performance`.
- Add `Group by` `Select` (`Holding`, `Currency`, `Account`, `Account group`, `Asset type`) and persist `groupBy` + `chartView` in `parsePrefs` / `savePrefs`.
- Wire `HoldingDrawer` state (`selectedKey: string | null`, resolved against `data.result.lines`).
- Keep `TableFooter` totals row aligned across all columns (including `Avg weight` `100.00%` when `averageCapital > 0`, `–` otherwise, and `Return` showing `total.contributionPp`).

- [ ] **Step 4: Run full verification suite**

Run: `pnpm type-check && pnpm lint && pnpm test:coverage && pnpm bundle && pnpm run verify:bundle`
Expected: all checks exit 0, coverage gates pass.

- [ ] **Step 5: Commit**

```bash
git add src/pages/attribution-page.tsx src/pages/attribution-page.test.tsx
git commit -m "feat(ui): integrate Group by rollups, cumulative chart, metrics columns, and holding drawer"
```
