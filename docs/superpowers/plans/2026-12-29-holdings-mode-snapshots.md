# Opt-In `HOLDINGS`-Mode Account Attribution (Snapshots) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add opt-in approximate price/FX attribution for `HOLDINGS`-mode accounts using Wealthfolio 3.9's `api.snapshots` API, clearly labeled in the UI while keeping exact transaction-mode accounts the default.

**Architecture:** Introduce a pure synthesizer (`src/lib/attribution/snapshots.ts`) that converts periodic snapshots into synthetic `TRANSFER_IN`/`TRANSFER_OUT` `EngineActivity` items so the existing `attribute()` engine runs unchanged with full reconciliation. Guard all snapshot IPC behind the opt-in `includeHoldingsAccounts` flag (default `false`) and declare `snapshots: ["getAll", "getByDate"]` in `manifest.json`.

**Tech Stack:** TypeScript 5.9, `decimal.js` 10.6, `@wealthfolio/addon-sdk` 3.9, React 19, Vitest 5.0.

**Spec:** Conversation roadmap (2026-12-29) — no separate spec doc; decisions pinned in this plan. Depends on [2026-12-29-engine-parity-and-performance.md](./2026-12-29-engine-parity-and-performance.md) (independent of Plans 2 & 3, integrates cleanly with `AttributionPage`).

## Global Constraints

- Wealthfolio 3.9 sandbox target: Chrome/Edge 107, Firefox 104, Safari 16; no Web Workers, no `localStorage`, no direct `fetch`, no CSS files shipped (Tailwind classes styled by host).
- Host-provided externals stay in sync across `package.json` `peerDependencies`, `manifest.json` `hostDependencies`, and `vite.config.ts` `hostProvidedDependencies` (verified by `src/addon.contract.test.ts` and `pnpm run verify:bundle`).
- Every permission in `manifest.json` must be a valid non-baseline entry in `PERMISSION_CATEGORIES` from `@wealthfolio/addon-sdk/permissions` with a non-empty `purpose`. This plan adds **only** `snapshots: ["getAll", "getByDate"]` (high risk in `PERMISSION_CATEGORIES`).
- Pure attribution engine (`src/lib/attribution/**`) has zero `@wealthfolio/addon-sdk` runtime imports and uses `decimal.js` for all money maths.
- Strict reconciliation invariant: per-line `|residual| <= 0.01` and portfolio-total `|residual| <= 0.01`; failures are always surfaced in UI.
- Coverage gates (`pnpm test:coverage`): global lines >= 90%, branches >= 85%, functions >= 90%, statements >= 90%; `src/lib/attribution/**.ts`: lines >= 95%, branches >= 90%, functions >= 95%, statements >= 95%.
- Quality gates: `pnpm type-check`, `pnpm lint`, `pnpm format:check`, `pnpm test:coverage`, `pnpm bundle && pnpm run verify:bundle`.
- `src/test/mocks/wealthfolio-ui.tsx` and `src/test/mocks/wealthfolio-ui-chart.tsx` alias `@wealthfolio/ui` and `@wealthfolio/ui/chart` in Vitest — any newly imported UI/chart symbol must be exported there too.

## Review Focus

1. `HOLDINGS`-mode account with zero snapshots on or before `end` (even when `includeHoldingsAccounts: true`) must be gracefully excluded with an informative notice rather than throwing or producing an empty line. (Pinned in Task 1 & Task 2.)
2. `HOLDINGS`-mode account whose first snapshot occurs _after_ `start` must open at `0` on `start`, book the first snapshot as a market-value inflow on its snapshot date, and accrue price/FX effects only from the day after that snapshot. (Pinned in Task 1.)
3. Holding present in snapshot S1 and absent in snapshot S2 must emit an explicit closing `TRANSFER_OUT` on S2's date so the position does not remain stuck until `end`. (Pinned in Task 1.)
4. Snapshot containing both foreign-currency securities (`holdingType === 'security'`) and foreign cash (`holdingType === 'cash'`) must synthesize separate asset and cash activities and fetch profiles, quotes, display names, and FX rates for snapshot-only assets that never appeared in `activities.getAll()`. (Pinned in Task 2.)
5. When `includeHoldingsAccounts` is `false` (default), `api.snapshots.getAll` and `api.snapshots.getByDate` must never be called and `AttributionResult` must remain bit-for-bit identical to before. (Pinned in Task 2.)

## File Structure

| File                                                                              | Responsibility                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/attribution/snapshots.ts` (create)                                       | Pure `SnapshotPosition`, `SnapshotRecord`, `synthesizeSnapshotActivities(...)` turning snapshot deltas into `EngineActivity[]` + warnings + discovered asset metadata.                                              |
| `src/lib/attribution/snapshots.test.ts` (create)                                  | Unit tests covering opening snapshot, mid-period entry, deltas, disappeared holdings, cash + FX, zero snapshots, and reconciliation with `attribute()` (Review Focus #1–#3).                                        |
| `manifest.json` (modify)                                                          | Declare `snapshots: ["getAll", "getByDate"]` permission with clear `purpose`.                                                                                                                                       |
| `src/lib/load.ts` (modify)                                                        | Add `includeHoldingsAccounts?: boolean` opt to `loadAttributionInput`, bounded-concurrency snapshot fetch, profile/name/quote/FX resolution for snapshot-only assets, `approximateAccounts: string[]` return field. |
| `src/lib/load.test.ts` (modify)                                                   | Unit tests for disabled no-IPC invariant, snapshot-only asset profile/quote/FX loading, and zero-snapshot exclusion (Review Focus #4 & #5).                                                                         |
| `src/test/factories.ts` (modify)                                                  | Add `snapshots.getAll` and `snapshots.getByDate` mocks.                                                                                                                                                             |
| `src/pages/attribution-page.tsx` & `src/pages/attribution-page.test.tsx` (modify) | Persist `includeHoldingsAccounts` in `ui.prefs`, render opt-in toggle when `HOLDINGS` accounts exist, show informational caveat notice listing `approximateAccounts`.                                               |
| `README.md`, `CLAUDE.md` (modify)                                                 | Document `snapshots` permission and opt-in approximate `HOLDINGS`-mode support.                                                                                                                                     |

---

### Task 1: Pure snapshot-to-activities synthesizer (`src/lib/attribution/snapshots.ts`)

**Files:**

- Create: `src/lib/attribution/snapshots.ts`
- Create: `src/lib/attribution/snapshots.test.ts`

**Interfaces:**

- Consumes: `EngineActivity` from `./types`, `Decimal` from `decimal.js`.
- Produces:
  - `export interface SnapshotPosition { kind: 'security' | 'cash'; assetId?: string | null; currency: string; quantity: string; }`
  - `export interface SnapshotRecord { date: string; positions: SnapshotPosition[]; }`
  - `export function synthesizeSnapshotActivities(accountId: string, accountName: string, snapshots: SnapshotRecord[], start: string | null, end: string): { activities: EngineActivity[]; warning: string | null; included: boolean; }`
    - Filters `snapshots` to `s.date <= end`, sorts ascending by `date`.
    - When `filtered.length === 0`: returns `{ activities: [], warning: 'Account "<name>" has no snapshots on or before <end> and is excluded.', included: false }`.
    - Keeps the latest snapshot on or before `start` (if `start !== null`) as the opening baseline, plus all snapshots in `(start, end]`. (If `start === null`, keeps all snapshots `<= end`.)
    - For the first kept snapshot: emits `TRANSFER_IN` for every non-zero position (securities: `{ date, accountId, type: 'TRANSFER_IN', assetId, quantity, currency }`; cash: `{ date, accountId, type: 'TRANSFER_IN', assetId: null, amount: quantity, currency }`).
    - For each subsequent kept snapshot: diffs the union of previous and current position keys (`security:<assetId>` / `cash:<currency>`).
      - `delta > 0`: `TRANSFER_IN` (securities use `quantity: delta`, cash uses `amount: delta`).
      - `delta < 0`: `TRANSFER_OUT` with `delta.abs()` (so a disappeared holding emits an explicit closing `TRANSFER_OUT` on the new snapshot's date).
      - `delta == 0`: no activity emitted.
    - Returns `included: true` and `warning: 'Account "<name>" uses periodic snapshots; quantity changes between snapshots are treated as flows at close price (income and intra-period trades are approximate).'`.

- [ ] **Step 1: Write the failing test**

Create `src/lib/attribution/snapshots.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { attribute } from './attribute';
import { synthesizeSnapshotActivities } from './snapshots';

describe('synthesizeSnapshotActivities', () => {
  it('excludes accounts with zero snapshots on or before end', () => {
    const res = synthesizeSnapshotActivities('h1', 'Manual IRA', [{ date: '2026-02-01', positions: [] }], '2026-01-01', '2026-01-31');
    expect(res.included).toBe(false);
    expect(res.activities).toEqual([]);
    expect(res.warning).toContain('no snapshots');
  });

  it('opens at 0 when the first snapshot is after start and closes disappeared holdings on S2', () => {
    const syn = synthesizeSnapshotActivities(
      'h1',
      'Manual IRA',
      [
        {
          date: '2026-01-03',
          positions: [
            { kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '10' },
            { kind: 'cash', currency: 'EUR', quantity: '500' },
          ],
        },
        {
          date: '2026-01-06',
          positions: [
            { kind: 'security', assetId: 'AAPL', currency: 'USD', quantity: '12' },
            { kind: 'cash', currency: 'EUR', quantity: '300' },
          ],
        },
        {
          date: '2026-01-08',
          positions: [{ kind: 'cash', currency: 'EUR', quantity: '300' }],
        },
      ],
      '2026-01-01',
      '2026-01-10',
    );
    expect(syn.included).toBe(true);

    const r = attribute({
      baseCurrency: 'USD',
      start: '2026-01-01',
      end: '2026-01-10',
      activities: syn.activities,
      quotes: {
        AAPL: {
          currency: 'USD',
          points: [
            { date: '2026-01-01', value: 100 },
            { date: '2026-01-03', value: 102 },
            { date: '2026-01-06', value: 105 },
            { date: '2026-01-08', value: 108 },
            { date: '2026-01-10', value: 110 },
          ],
        },
      },
      fxToBase: {
        EUR: [
          { date: '2026-01-01', value: 1.1 },
          { date: '2026-01-10', value: 1.12 },
        ],
      },
    });
    const aapl = r.lines.find((l) => l.key === 'asset:AAPL')!;
    expect(aapl.startValue.toNumber()).toBe(0);
    expect(aapl.endValue.toNumber()).toBe(0);
    expect(aapl.reconciled).toBe(true);
    expect(aapl.priceEffect.toNumber()).toBe(3 * 10 + 3 * 12); // (105-102)*10 + (108-105)*12
    const eur = r.lines.find((l) => l.key === 'cash:EUR')!;
    expect(eur.reconciled).toBe(true);
    expect(r.total.reconciled).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/lib/attribution/snapshots.test.ts`
Expected: FAIL with module not found `./snapshots`.

- [ ] **Step 3: Implement `src/lib/attribution/snapshots.ts`**

Sum duplicate positions with the same key inside a single snapshot using `decimal.js`, ignore `AlternativeAsset` entries (unless later requested), and assign deterministic `id` strings like `snap:${accountId}:${date}:${key}` so `compareActivities` ordering is stable.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test src/lib/attribution/snapshots.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/attribution/snapshots.ts src/lib/attribution/snapshots.test.ts
git commit -m "feat(engine): add pure snapshot-to-activities synthesizer for holdings-mode accounts"
```

---

### Task 2: Declare `snapshots` permission and integrate into `loadAttributionInput`

**Files:**

- Modify: `manifest.json:41-87`
- Modify: `src/test/factories.ts`
- Modify: `src/lib/load.ts`
- Modify: `src/lib/load.test.ts`

**Interfaces:**

- Consumes: `synthesizeSnapshotActivities`, `SnapshotPosition`, `SnapshotRecord` from `./attribution/snapshots`, `api.snapshots.getAll`, `api.snapshots.getByDate`.
- Produces:
  - `manifest.json` adds `{ "category": "snapshots", "functions": ["getAll", "getByDate"], "purpose": "Read periodic holdings snapshots so holdings-mode accounts can be included in approximate attribution" }`.
  - `loadAttributionInput` accepts `includeHoldingsAccounts?: boolean` in `opts` (default `false`).
  - `LoadedInput.approximateAccounts: string[]` (names of `HOLDINGS`-mode accounts included via snapshots).
  - When `includeHoldingsAccounts` is `false`: NEVER calls `api.snapshots.getAll` or `api.snapshots.getByDate`; `excludedAccounts` lists every in-scope `HOLDINGS` account and `approximateAccounts` is `[]`.
  - When `includeHoldingsAccounts` is `true`:
    - Fetches `api.snapshots.getAll(account.id, undefined, opts.end)` per in-scope `HOLDINGS` account with bounded `IPC_CONCURRENCY = 8`.
    - Keeps the latest snapshot date `<= start` (if any) plus all snapshot dates in `(start, end]`, then fetches `api.snapshots.getByDate(account.id, date)` with bounded `IPC_CONCURRENCY = 8`.
    - Maps each `Holding` (`holdingType === 'security'` → `kind: 'security', assetId: h.instrument?.id ?? h.id, currency: h.localCurrency, quantity: String(h.quantity)`; `holdingType === 'cash'` → `kind: 'cash', currency: h.localCurrency, quantity: String(h.quantity)`).
    - Records display names (and `fullNames`) for snapshot-only assets using `h.instrument?.symbol` / `h.instrument?.name` (applying the same Morningstar ID rule).
    - Fetches `api.assets.getProfile` for snapshot-only asset IDs missing from `base.multipliers` (merging multipliers and `assetMeta` for that load; surfacing profile errors scoped to in-scope assets).
    - Appends synthetic activities before `activeAssetIds(...)`, quote fetching, and FX fetching so snapshot-only assets get full quote history and FX rates.
    - Adds `account.id` to `accountIds` when `included === true` and `account.name` to `approximateAccounts`; adds `account.name` to `excludedAccounts` when `included === false` (zero snapshots).

- [ ] **Step 1: Write the failing tests**

Add to `src/lib/load.test.ts`:

1. `never calls api.snapshots when includeHoldingsAccounts is false or omitted`.
2. `loads snapshots, profiles, names, quotes, and FX rates for snapshot-only foreign securities and foreign cash when includeHoldingsAccounts is true`.
3. `excludes HOLDINGS account with zero snapshots even when includeHoldingsAccounts is true and records warning`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/lib/load.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `manifest.json`, `src/test/factories.ts`, and `src/lib/load.ts`**

Add `snapshots: { getAll: vi.fn().mockResolvedValue([]), getByDate: vi.fn().mockResolvedValue([]) }` to `src/test/factories.ts`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/load.test.ts src/addon.contract.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add manifest.json src/test/factories.ts src/lib/load.ts src/lib/load.test.ts
git commit -m "feat(load): add opt-in snapshot loading for holdings-mode accounts"
```

---

### Task 3: Add opt-in UI toggle, approximation notice, and update documentation

**Files:**

- Modify: `src/test/mocks/wealthfolio-ui.tsx` (export `Switch` if not already added by Plan 3)
- Modify: `src/pages/attribution-page.tsx`
- Modify: `src/pages/attribution-page.test.tsx`
- Modify: `README.md`
- Modify: `CLAUDE.md`

**Interfaces:**

- Consumes: `LoadedInput.approximateAccounts`, `includeHoldingsAccounts` opt on `loadAttributionInput`.
- Produces:
  - `Prefs.includeHoldingsAccounts?: boolean` (default `false`, validated as `boolean` in `parsePrefs`).
  - `reportKey` includes `includeHoldingsAccounts ? 'with-holdings' : 'tx-only'`.
  - Renders a compact `Switch` labeled `"Include holdings-mode accounts (approx.)"` only when `base.data?.accounts.some((a) => a.trackingMode === 'HOLDINGS')`.
  - When `data.approximateAccounts.length > 0`, displays an informational `Alert` naming those accounts and stating that changes between snapshots are treated as close-price flows (income and intra-period trades are approximate).
  - Updated `README.md` (Permissions and Known limits sections) and `CLAUDE.md` (permissions list and snapshot loader note).

- [ ] **Step 1: Write failing integration tests in `src/pages/attribution-page.test.tsx`**

Add tests asserting:

1. By default, toggle is unchecked, `api.snapshots.getAll` is not called, and the `holdings tracking` exclusion note appears.
2. Toggling `"Include holdings-mode accounts (approx.)"` persists `includeHoldingsAccounts: true`, triggers `api.snapshots.getAll`, and displays the approximate-attribution notice when snapshots exist.
3. Toggle is hidden when no `HOLDINGS`-mode account exists.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/pages/attribution-page.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement toggle/notice in `src/pages/attribution-page.tsx` and update `README.md` and `CLAUDE.md`**

- [ ] **Step 4: Run full verification suite**

Run: `pnpm type-check && pnpm lint && pnpm format:check && pnpm test:coverage && pnpm bundle && pnpm run verify:bundle`
Expected: all checks exit 0, coverage gates pass, bundle verification passes.

- [ ] **Step 5: Commit**

```bash
git add src/pages/attribution-page.tsx src/pages/attribution-page.test.tsx README.md CLAUDE.md
git commit -m "feat(ui): add opt-in toggle and caveat notice for holdings-mode snapshot attribution"
```
