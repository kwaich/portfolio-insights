# UI/UX Polish, Exports, Filters & Host Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the contribution chart for large portfolios and diverging bars, add table search/filters and CSV export, support multi-account/group filtering and expanded period presets, integrate read-only balance privacy, batch price re-sync, and passive live auto-refresh.

**Architecture:** Extract `ContributionChart`, `TableToolbar`, and `AccountFilter` into `src/components/attribution/` and pure CSV generation into `src/lib/export-csv.ts`. Extend `src/lib/period.ts` for `6M`, `5Y`, and prior calendar years (`YEAR:YYYY`), and extend `resyncPrices` in `src/lib/load.ts` for batch syncing. Add `files.openSaveDialog` to `manifest.json` with clipboard copy available with zero extra permission.

**Tech Stack:** React 19, TypeScript 5.9, `@wealthfolio/addon-sdk` 3.9, `@wealthfolio/ui` (`Popover`, `Checkbox`, `Switch`, `Input`, `useBalancePrivacy`), `@wealthfolio/ui/chart` (`ComposedChart`, `Bar`, `Scatter`), `date-fns` 4.1, Vitest 5.0.

**Spec:** Conversation roadmap (2026-12-29) — no separate spec doc; decisions pinned in this plan. Depends on [2026-12-29-engine-parity-and-performance.md](./2026-12-29-engine-parity-and-performance.md) and [2026-12-29-analytics-views-and-drilldown.md](./2026-12-29-analytics-views-and-drilldown.md).

## Global Constraints

- Wealthfolio 3.9 sandbox target: Chrome/Edge 107, Firefox 104, Safari 16; no Web Workers, no `localStorage`, no direct `fetch`, no CSS files shipped (Tailwind classes styled by host).
- Host-provided externals stay in sync across `package.json` `peerDependencies`, `manifest.json` `hostDependencies`, and `vite.config.ts` `hostProvidedDependencies` (verified by `src/addon.contract.test.ts` and `pnpm run verify:bundle`).
- Every permission in `manifest.json` must be a valid non-baseline entry in `PERMISSION_CATEGORIES` from `@wealthfolio/addon-sdk/permissions` with a non-empty `purpose`. This plan adds **only** `files: ["openSaveDialog"]`.
- Pure attribution engine (`src/lib/attribution/**`) has zero `@wealthfolio/addon-sdk` runtime imports and uses `decimal.js` for all money maths.
- Strict reconciliation invariant: per-line `|residual| <= 0.01` and portfolio-total `|residual| <= 0.01`; failures are always surfaced in UI.
- Coverage gates (`pnpm test:coverage`): global lines >= 90%, branches >= 85%, functions >= 90%, statements >= 90%; `src/lib/attribution/**.ts`: lines >= 95%, branches >= 90%, functions >= 95%, statements >= 95%.
- Quality gates: `pnpm type-check`, `pnpm lint`, `pnpm format:check`, `pnpm test:coverage`, `pnpm bundle && pnpm run verify:bundle`.
- `src/test/mocks/wealthfolio-ui.tsx` and `src/test/mocks/wealthfolio-ui-chart.tsx` alias `@wealthfolio/ui` and `@wealthfolio/ui/chart` in Vitest — any newly imported UI/chart symbol must be exported there too.

## Review Focus

1. Balance privacy (`useBalancePrivacy`) must strictly read `isBalanceHidden` and NEVER invoke `toggleBalanceVisibility()` inside the sandbox; when `isBalanceHidden === true`, every monetary amount across Summary, Table, Drawer, and `$`-mode Charts renders masked (`••••`) while `%` contributions and FX move percentages stay visible. (Pinned in Task 5.)
2. CSV export with holding names containing commas, quotes, newlines, or leading formula chars (`=`, `+`, `-`, `@`) must RFC-4180 quote and prefix-neutralize text cells while keeping negative numeric values (`-156.08`) unprefixed as numbers. (Pinned in Task 2.)
3. Legacy `ui.prefs` containing `{ accountId: "a1" }` (without `accountIds`) or containing an `accountIds` array with a deleted account must migrate cleanly and fall back to All accounts when none remain. (Pinned in Task 3.)
4. Passive `events.portfolio.onUpdateComplete` subscription must ignore events fired by our own active `resyncPrices` mutation (preventing double invalidation/loops) and cleanly unlisten even if the subscribe promise resolves after unmount. (Pinned in Task 4.)
5. `ContributionChart` with 25 rows where 10 have `0.00%` contribution (including `Cash USD`) must filter out all-zero rows, cap to Top 6 + Bottom 6 + aggregated `Other (k)` whose net equals the exact sum of omitted rows, and toggle `"Show all"`. (Pinned in Task 1.)

## File Structure

| File                                                                              | Responsibility                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/components/attribution/contribution-chart.tsx` (create)                      | Memoized `ContributionChart`: zero-row filter, Top 6 / Bottom 6 + `Other (k)` + `Show all`, `ComposedChart` + stacked `Bar` + `Scatter` net dot, Net tooltip row, `%` vs. `$` toggle.                               |
| `src/components/attribution/contribution-chart.test.tsx` (create)                 | Tests for zero filtering, capping, `Other (k)` exact sum, `Show all`, `%`/`$` toggle (Review Focus #5).                                                                                                             |
| `src/lib/export-csv.ts` (create)                                                  | Pure `buildAttributionCsv(...)` (RFC 4180 + formula neutralization) and `exportAttributionCsv(...)` using `files.openSaveDialog` with clipboard fallback.                                                           |
| `src/lib/export-csv.test.ts` (create)                                             | Tests for RFC 4180 escaping, formula neutralization, numeric sign preservation, save dialog & clipboard fallback (Review Focus #2).                                                                                 |
| `src/components/attribution/table-toolbar.tsx` (create)                           | Search input, currency filter `Select`, `Hide cash` and `Hide closed` switches, `Export CSV` / `Copy CSV` buttons.                                                                                                  |
| `src/components/attribution/account-filter.tsx` (create)                          | Multi-account & account-group `Popover` + `Checkbox` picker separating active accounts (grouped by `Account.group`), collapsed `Archived`, and `Holdings only` badges.                                              |
| `src/components/attribution/account-filter.test.tsx` (create)                     | Tests for multi-select, group toggle, archived collapse, holdings badge.                                                                                                                                            |
| `src/lib/period.ts` & `src/lib/period.test.ts` (modify)                           | Add `'6M'`, `'5Y'`, dynamic `YEAR:YYYY`, and `availableYears(...)`.                                                                                                                                                 |
| `src/lib/load.ts` & `src/lib/load.test.ts` (modify)                               | Update `resyncPrices(api, assetIds: string                                                                                                                                                                          | string[], signal?)` for batch sync. |
| `manifest.json` (modify)                                                          | Add `files: ["openSaveDialog"]` permission with clear `purpose`.                                                                                                                                                    |
| `src/test/factories.ts` (modify)                                                  | Add `files.openSaveDialog` mock.                                                                                                                                                                                    |
| `src/test/mocks/wealthfolio-ui.tsx` (modify)                                      | Add `Input`, `Popover`, `PopoverTrigger`, `PopoverContent`, `Checkbox`, `Switch`, `useBalancePrivacy`.                                                                                                              |
| `src/test/mocks/wealthfolio-ui-chart.tsx` (modify)                                | Add `Scatter`.                                                                                                                                                                                                      |
| `src/pages/attribution-page.tsx` & `src/pages/attribution-page.test.tsx` (modify) | Wire `ContributionChart`, `TableToolbar`, `AccountFilter`, expanded periods, read-only `useBalancePrivacy`, batch `Re-sync all`, manual Refresh, passive `onUpdateComplete` subscription (Review Focus #1, #3, #4). |

---

### Task 1: Extract & upgrade `ContributionChart`

**Files:**

- Modify: `src/test/mocks/wealthfolio-ui-chart.tsx` (export `Scatter`)
- Create: `src/components/attribution/contribution-chart.tsx`
- Create: `src/components/attribution/contribution-chart.test.tsx`

**Interfaces:**

- Consumes: `RollupRow` from `../../lib/attribution/rollup`, `clampZero`, `niceAxis` from `../../lib/format`, `ComposedChart`, `Bar`, `Scatter`, `CartesianGrid`, `ChartContainer`, `ChartLegend`, `ChartLegendContent`, `ChartTooltip`, `ChartTooltipContent`, `ReferenceLine`, `XAxis`, `YAxis` from `@wealthfolio/ui/chart`.
- Produces:
  - `export function ContributionChart(props: { rows: RollupRow[]; baseCurrency: string; averageCapital: Decimal; unit?: 'pp' | 'ccy'; onUnitChange?: (u: 'pp' | 'ccy') => void; maskMoney?: boolean; }): JSX.Element`
    - Filters out rows where rounded displayed `price`, `fx`, and `income` are all zero (e.g. `Cash USD`).
    - When not expanded (`showAll === false`) and remaining rows > 12: keeps Top 6 positive-net + Bottom 6 negative-net (or top 12 by `|net|` if fewer than 6 on one side), aggregates the rest into a single `Other (${k})` row whose `price`, `fx`, `income`, and `net` equal the exact sum of the omitted rows. Shows a `Show all (${n})` / `Show top & bottom` toggle button.
    - Renders `ComposedChart` (`layout="vertical"`) with stacked `Bar` (`price`, `fx`, `income`) and a `Scatter` dot marking `net` contribution per row.
    - Tooltip appends a `Net total` row after `Price`, `FX`, `Income`.
    - Supports `%` vs. base-currency (`baseCurrency`) toggle; forces base-currency mode when `averageCapital.lte(0)`. Masks tooltip currency figures with `'••••'` when `maskMoney === true && unit === 'ccy'`.
    - Wraps derived chart array, `stackExtent`, and `niceAxis` in `useMemo`.

- [ ] **Step 1: Write the failing test**

Create `src/components/attribution/contribution-chart.test.tsx` with a 25-row fixture (10 all-zero rows including `Cash USD`, 8 positive rows, 7 negative rows) asserting:

- All-zero rows (`Cash USD`) are excluded from `data-chart-data`.
- Default view contains 13 entries (`6` top + `6` bottom + `Other (3)`), and `Other (3)`'s `net` matches the exact sum of the 3 omitted rows.
- Clicking `Show all (15)` renders all 15 non-zero rows and removes `Other`.
- Switching unit toggle to `USD` switches values from `contributionPp` to base-currency `gain`.
- Legend order remains `price,fx,income`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/components/attribution/contribution-chart.test.tsx`
Expected: FAIL with module not found `./contribution-chart`.

- [ ] **Step 3: Add `Scatter` mock and implement `ContributionChart`**

Implement `src/components/attribution/contribution-chart.tsx` and update `src/test/mocks/wealthfolio-ui-chart.tsx`. Ensure `ComposedChart` forwards `data-chart-data` and `layout`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test src/components/attribution/contribution-chart.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/test/mocks/wealthfolio-ui-chart.tsx src/components/attribution/contribution-chart.tsx src/components/attribution/contribution-chart.test.tsx
git commit -m "feat(ui): upgrade ContributionChart with zero filtering, Other bucket, net marker, and unit toggle"
```

---

### Task 2: Add CSV export, `files.openSaveDialog` permission, and `TableToolbar`

**Files:**

- Modify: `manifest.json:41-87`
- Modify: `src/test/factories.ts`
- Modify: `src/test/mocks/wealthfolio-ui.tsx` (export `Input`, `Switch`)
- Create: `src/lib/export-csv.ts`
- Create: `src/lib/export-csv.test.ts`
- Create: `src/components/attribution/table-toolbar.tsx`

**Interfaces:**

- Consumes: `AddonContext` from `@wealthfolio/addon-sdk`, `RollupRow` from `./attribution/rollup`, `Components` from `./attribution/types`.
- Produces:
  - `manifest.json` adds `{ "category": "files", "functions": ["openSaveDialog"], "purpose": "Save the attribution table as a CSV file" }`.
  - `src/lib/export-csv.ts`:
    - `export function escapeCsvText(value: string): string` (RFC-4180 quotes if containing `,`, `"`, `\n`, `\r`; prefixes leading `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`).
    - `export function buildAttributionCsv(rows: RollupRow[], total: Components & { averageCapital: Decimal; averageWeightPct: Decimal | null }, baseCurrency: string): string` (header + rows + Total row; numeric cells stay unprefixed plain decimals like `-156.08` to 2 dp; text cells pass through `escapeCsvText`).
    - `export async function saveAttributionCsv(ctx: AddonContext, filename: string, csv: string): Promise<'saved' | 'copied'>` (calls `ctx.api.files.openSaveDialog(csv, filename)`; if unavailable or rejected by host, falls back to `navigator.clipboard.writeText(csv)`).
  - `src/components/attribution/table-toolbar.tsx`:
    - `export function TableToolbar(props: { search: string; onSearchChange: (v: string) => void; currency: string; onCurrencyChange: (v: string) => void; currencies: string[]; hideCash: boolean; onHideCashChange: (v: boolean) => void; hideClosed: boolean; onHideClosedChange: (v: boolean) => void; showCashAndClosedToggles: boolean; onExportCsv: () => void; onCopyCsv: () => void; disableExport?: boolean; }): JSX.Element`

- [ ] **Step 1: Write the failing test**

Create `src/lib/export-csv.test.ts`:

```ts
import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import { makeAddonContext } from '../test/factories';
import { buildAttributionCsv, escapeCsvText, saveAttributionCsv } from './export-csv';

describe('export-csv', () => {
  it('RFC-4180 quotes and formula-neutralizes text cells without prefixing negative numbers', () => {
    expect(escapeCsvText('Acme, "Inc."')).toBe('"Acme, ""Inc."""');
    expect(escapeCsvText('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvText('+100')).toBe("'+100");
    expect(escapeCsvText('-foo\nbar')).toBe('"\'-foo\nbar"');
    expect(escapeCsvText('@cmd')).toBe("'@cmd");

    const D = (n: number) => new Decimal(n);
    const csv = buildAttributionCsv(
      [
        {
          key: 'asset:X',
          id: 'X',
          kind: 'asset',
          label: '=BAD, "Co"',
          currency: 'USD',
          memberCount: 1,
          startValue: D(100),
          endValue: D(80),
          netFlows: D(0),
          income: D(0),
          grossIncome: D(0),
          feesAndTaxes: D(0),
          priceEffect: D(-20),
          fxEffect: D(0),
          gain: D(-20),
          contributionPp: D(-20),
          pricePp: D(-20),
          fxPp: D(0),
          incomePp: D(0),
          averageCapital: D(100),
          averageWeightPct: D(100),
          standaloneReturnPct: D(-20),
          closed: false,
          gaps: [],
          residual: D(0),
          reconciled: true,
        },
      ],
      {
        startValue: D(100),
        endValue: D(80),
        netFlows: D(0),
        income: D(0),
        grossIncome: D(0),
        feesAndTaxes: D(0),
        priceEffect: D(-20),
        fxEffect: D(0),
        gain: D(-20),
        contributionPp: D(-20),
        pricePp: D(-20),
        fxPp: D(0),
        incomePp: D(0),
        averageCapital: D(100),
        averageWeightPct: D(100),
        residual: D(0),
        reconciled: true,
      },
      'USD',
    );
    const lines = csv.split('\n');
    expect(lines[1]).toContain('"\'=BAD, ""Co"""');
    expect(lines[1]).toContain(',-20.00,');
  });

  it('calls files.openSaveDialog and falls back to clipboard copy on error', async () => {
    const { ctx, api } = makeAddonContext();
    expect(await saveAttributionCsv(ctx, 'report.csv', 'a,b')).toBe('saved');
    expect(api.files.openSaveDialog).toHaveBeenCalledWith('a,b', 'report.csv');

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true });
    api.files.openSaveDialog.mockRejectedValue(new Error('denied'));
    expect(await saveAttributionCsv(ctx, 'report.csv', 'a,b')).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('a,b');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/lib/export-csv.test.ts`
Expected: FAIL with module not found `./export-csv`.

- [ ] **Step 3: Implement CSV helper, manifest permission, mocks, and `TableToolbar`**

Update `manifest.json`, `src/test/factories.ts` (add `files: { openSaveDialog: vi.fn().mockResolvedValue(true) }`), `src/test/mocks/wealthfolio-ui.tsx` (`Input`, `Switch`), `src/lib/export-csv.ts`, and `src/components/attribution/table-toolbar.tsx`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/export-csv.test.ts src/addon.contract.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add manifest.json src/test/factories.ts src/test/mocks/wealthfolio-ui.tsx src/lib/export-csv.ts src/lib/export-csv.test.ts src/components/attribution/table-toolbar.tsx
git commit -m "feat(ui): add RFC-4180 CSV export, files permission, and table filter toolbar"
```

---

### Task 3: Expand period presets (`6M`, `5Y`, `YEAR:YYYY`) and build `AccountFilter`

**Files:**

- Modify: `src/lib/period.ts`
- Modify: `src/lib/period.test.ts`
- Modify: `src/test/mocks/wealthfolio-ui.tsx` (export `Popover`, `PopoverTrigger`, `PopoverContent`, `Checkbox`)
- Create: `src/components/attribution/account-filter.tsx`
- Create: `src/components/attribution/account-filter.test.tsx`

**Interfaces:**

- Consumes: `Account` from `@wealthfolio/addon-sdk`.
- Produces:
  - `src/lib/period.ts`:
    - `export const PERIOD_VALUES = ['1M', '3M', '6M', 'YTD', '1Y', '5Y', 'ALL', 'CUSTOM'] as const;`
    - `export type Period = (typeof PERIOD_VALUES)[number] | \`YEAR:${number}\`;`
    - `isPeriod(v)` accepts `PERIOD_VALUES` or `/^YEAR:(19|20)\d{2}$/`.
    - `periodRange('6M', today)` → `subMonths(today, 6)`; `'5Y'` → `subYears(today, 5)`; `'YEAR:2025'` → `{ start: '2024-12-31', end: '2025-12-31' }` (clamped to `today` if current/future year; `undefined` if year > current year).
    - `export function availableYears(firstActivityDay: string | undefined, today: Date): number[]` (descending list of complete prior calendar years back to `firstActivityDay`'s year, max 10 years).
  - `src/components/attribution/account-filter.tsx`:
    - `export function AccountFilter(props: { accounts: Account[]; selectedIds: string[]; onChange: (ids: string[]) => void; }): JSX.Element` (`selectedIds.length === 0` means All accounts).
    - Groups active non-archived accounts by `account.group?.trim() || 'Accounts'` with a group checkbox toggling all members in that group.
    - Collapses `account.isArchived` accounts under a `<details>` `"Archived (k)"` section.
    - Shows a muted `"Holdings only"` `Badge` next to `trackingMode === 'HOLDINGS'` accounts.
  - Note on `ui.prefs` migration (implemented in Task 5 when wiring `AttributionPage`): `parsePrefs` accepts legacy `{ accountId: 'a1' }` → `{ accountIds: ['a1'] }`, drops deleted ids against `base.data.accounts`, and falls back to `[]` (All accounts) when none remain.

- [ ] **Step 1: Write the failing tests**

Extend `src/lib/period.test.ts` with tests for `'6M'`, `'5Y'`, `'YEAR:2025'`, `'YEAR:2027'` (future year → `undefined`), `'YEAR:abcd'` (`isPeriod` → `false`), and `availableYears('2023-04-10', new Date(2026, 9, 5))` → `[2025, 2024, 2023]`.

Create `src/components/attribution/account-filter.test.tsx` testing:

- Group toggle selects/deselects all accounts in `"Retirement"`.
- Archived account appears inside collapsed `Archived (1)` section.
- `HOLDINGS`-mode account displays `Holdings only` badge.
- `"Clear (All accounts)"` resets `selectedIds` to `[]`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/lib/period.test.ts src/components/attribution/account-filter.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `src/lib/period.ts`, Popover/Checkbox mocks, and `src/components/attribution/account-filter.tsx`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/period.test.ts src/components/attribution/account-filter.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/period.ts src/lib/period.test.ts src/test/mocks/wealthfolio-ui.tsx src/components/attribution/account-filter.tsx src/components/attribution/account-filter.test.tsx
git commit -m "feat(ui): add 6M/5Y/year presets and multi-account AccountFilter"
```

---

### Task 4: Batch `resyncPrices(api, assetIds)` and passive `onUpdateComplete` auto-refresh

**Files:**

- Modify: `src/lib/load.ts:257-300`
- Modify: `src/lib/load.test.ts`

**Interfaces:**

- Consumes: `HostAPI`, `UnlistenFn` from `@wealthfolio/addon-sdk`.
- Produces:
  - `export async function resyncPrices(api: HostAPI, assetIds: string | string[], signal?: AbortSignal): Promise<void>` — normalizes to deduplicated non-empty `string[]`; returns immediately if empty; passes the array directly to `api.market.sync(ids, true)`.
  - `export function subscribePortfolioUpdates(api: HostAPI, onUpdate: () => void, isSuppressed: () => boolean): () => void` — subscribes to `api.events.portfolio.onUpdateComplete`, skips `onUpdate()` when `isSuppressed()` is true (preventing double invalidation during our own active `resyncPrices` mutation), and safely unlistens even if the subscribe promise resolves after cleanup.

- [ ] **Step 1: Write the failing tests**

Add to `src/lib/load.test.ts`:

```ts
it('batches multiple assetIds in a single market.sync call and skips empty arrays', async () => {
  const { api, hostApi } = makeHostApi();
  await resyncPrices(hostApi, []);
  expect(api.market.sync).not.toHaveBeenCalled();

  let emit!: () => void;
  api.events.portfolio.onUpdateComplete.mockImplementation(async (cb) => {
    emit = () => cb({ payload: undefined });
    return () => {};
  });
  const p = resyncPrices(hostApi, ['A', 'B', 'A']);
  await vi.waitFor(() => expect(api.market.sync).toHaveBeenCalledWith(['A', 'B'], true));
  emit();
  await p;
});

it('ignores suppressed updates and safely unlistens when resolved after teardown', async () => {
  const { api, hostApi } = makeHostApi();
  let resolveListen!: (u: () => void) => void;
  const unlisten = vi.fn();
  let cb!: () => void;
  api.events.portfolio.onUpdateComplete.mockImplementation((handler) => {
    cb = () => handler({ payload: undefined });
    return new Promise((r) => {
      resolveListen = r;
    });
  });

  let suppressed = true;
  const onUpdate = vi.fn();
  const stop = subscribePortfolioUpdates(hostApi, onUpdate, () => suppressed);
  cb();
  expect(onUpdate).not.toHaveBeenCalled();
  suppressed = false;
  cb();
  expect(onUpdate).toHaveBeenCalledTimes(1);

  stop();
  resolveListen(unlisten);
  await Promise.resolve();
  expect(unlisten).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/lib/load.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement batch `resyncPrices` and `subscribePortfolioUpdates` in `src/lib/load.ts`**

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test src/lib/load.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/load.ts src/lib/load.test.ts
git commit -m "feat(load): support batch price re-sync and safe passive portfolio update subscription"
```

---

### Task 5: Integrate `AccountFilter`, `TableToolbar`, expanded periods, batch Re-sync, live refresh & read-only `useBalancePrivacy` into `AttributionPage`

**Files:**

- Modify: `src/test/mocks/wealthfolio-ui.tsx` (export `useBalancePrivacy` reading a configurable mock flag + asserting `toggleBalanceVisibility` spy)
- Modify: `src/pages/attribution-page.tsx`
- Modify: `src/pages/attribution-page.test.tsx`

**Interfaces:**

- Consumes: `ContributionChart`, `TableToolbar`, `AccountFilter`, `buildAttributionCsv`, `saveAttributionCsv`, `availableYears`, `resyncPrices`, `subscribePortfolioUpdates`, `useBalancePrivacy` (strictly destructuring `{ isBalanceHidden }` only — NEVER `toggleBalanceVisibility`).
- Produces:
  - `Prefs` supports `accountIds: string[]` (migrating legacy `accountId` in `parsePrefs` and dropping deleted account ids).
  - Compact `Refresh` button calling `queryClient.invalidateQueries({ queryKey: ['portfolio-insights'] })`.
  - `Re-sync all` button in the `Missing prices` alert calling `resync.mutate(gapLines.map((l) => l.id))` (single `resyncPrices` call; tracks `syncingRef.current = true` while pending so passive `subscribePortfolioUpdates` suppresses duplicate invalidations).
  - Privacy mode: when `isBalanceHidden === true`, mask every base-currency amount across `SummaryCard`, `Table` cells (Start, End, Net flows, Income, Price effect, FX effect, Total gain, Total footer, Income tooltip), `HoldingDrawer`, and `$`-mode Charts (`'••••'`), while keeping `%` contributions, weights, returns, and FX move percentages visible.

- [ ] **Step 1: Write failing integration tests in `src/pages/attribution-page.test.tsx`**

Add tests asserting:

1. Legacy `ui.prefs` JSON `{"period":"YTD","accountId":"a1"}` migrates cleanly to `accountIds: ['a1']`, and deleted account IDs fall back to All accounts (`[]`).
2. When `useBalancePrivacy` returns `isBalanceHidden: true`, monetary cells show `••••`, percentage contributions remain visible, and `toggleBalanceVisibility` is never called.
3. Filtering with `TableToolbar` search + `Hide cash` narrows table rows without altering the footer portfolio total.
4. Clicking `Re-sync all` in the `Missing prices` alert calls `api.market.sync` once with all gapped asset IDs.
5. Passive `onUpdateComplete` invalidates report queries when idle, but is ignored while `resync` is in flight.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/pages/attribution-page.test.tsx`
Expected: FAIL

- [ ] **Step 3: Wire everything into `src/pages/attribution-page.tsx` and update `wealthfolio-ui.tsx` mock**

Keep `TableToolbar` filtering purely client-side on `rollupRows` (and keep the `Total` footer showing portfolio totals). Add a small `year` `Select` beside the period toggle group when `availableYears(...)` is non-empty so the toggle group stays compact on narrower screens.

- [ ] **Step 4: Run full verification suite**

Run: `pnpm type-check && pnpm lint && pnpm format:check && pnpm test:coverage && pnpm bundle && pnpm run verify:bundle`
Expected: all checks exit 0, coverage gates pass, bundle verification passes.

- [ ] **Step 5: Commit**

```bash
git add src/test/mocks/wealthfolio-ui.tsx src/pages/attribution-page.tsx src/pages/attribution-page.test.tsx
git commit -m "feat(ui): wire account filter, table toolbar, CSV export, batch resync, live refresh, and privacy mode"
```
