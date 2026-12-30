# Engine Parity, Analytics Data & Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expand the pure attribution engine to cover remaining Wealthfolio activity types, separate gross income from fees/taxes, emit cumulative daily series and per-holding return/weight/price metrics, optimize multi-year loops, and cache FX rates across period switches — with zero new manifest permissions.

**Architecture:** All accounting logic stays in the pure, SDK-free `src/lib/attribution/` module using `decimal.js`. `src/lib/load.ts` maps SDK records onto `AttributionInput`, extracts the full performance summary from the existing `performance.calculateSummary` call, and adds a React Query-backed date-map FX rate cache so shrinking or expanding periods only fetches missing `(currency, date)` pairs.

**Tech Stack:** TypeScript 5.9, `decimal.js` 10.6, `@tanstack/react-query` 5.90, `@wealthfolio/addon-sdk` 3.9, Vitest 5.0 (V8 coverage).

**Spec:** Conversation roadmap (2026-12-29) — no separate spec doc; decisions pinned in this plan.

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

1. Same-day `CONVERSION_OUT` + `CONVERSION_IN` across currencies with FX spread vs. close rates must reconcile on both lines and portfolio total (`reconciled === true`, `|residual| <= 0.01`). (Pinned in Task 2.)
2. Cash-settled `OPTION_ASSIGNMENT` on a _short_ option (negative `held`, positive `amount` or negative `rawAmount`) must close the short position toward zero and debit cash (never double the short or credit cash). (Pinned in Task 2.)
3. `CREDIT` with `FEE_REFUND` / `TAX_REFUND` must credit `feesAndTaxes` (not `grossIncome`), preserving `grossIncome + feesAndTaxes === income` and total reconciliation. (Pinned in Task 3.)
4. Multi-year portfolio with an asset unheld for the first 200 days must yield identical `daily`, `averageCapital`, `averageWeightPct`, and `standaloneReturnPct` with the zero-quantity skip optimization, and `sum(line.averageWeightPct)` must equal `100` when `averageCapital > 0`. (Pinned in Task 1 & Task 4.)
5. FX rate cache partial hit when expanding a period (e.g. `1M` cached first, then switching to `1Y`) must query `api.exchangeRates.getRatesForDates` only for missing dates and merge cleanly without duplicate or dropped dates. (Pinned in Task 5.)

## File Structure

| File                                             | Responsibility                                                                                                                                                                                                                                                   |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/attribution/types.ts` (modify)          | Add `accountId?` on `EngineActivity`, `grossIncome`/`feesAndTaxes` on `Components`, `DailyPoint`/`PortfolioDailyPoint`, and per-line metrics (`averageCapital`, `averageWeightPct`, `standaloneReturnPct`, `startPrice`, `endPrice`, `closed`, `daily`).         |
| `src/lib/attribution/attribute.ts` (modify)      | Single-sort `splitAdjusted`, zero-quantity daily loop guard, new activity types (`CONVERSION_IN`/`OUT`, cash-settled options, `ADJUSTMENT` ROC/notional, liability subtypes), `grossIncome`/`feesAndTaxes` tracking, daily cumulative series & per-line metrics. |
| `src/lib/attribution/attribute.test.ts` (modify) | Unit tests for Tasks 1–4 including Review Focus #1–#4.                                                                                                                                                                                                           |
| `src/lib/load.ts` (modify)                       | `accountId` passthrough, `assetMeta` on `BaseData`, `fullNames` & `accountIds?` & `performance` on `loadAttributionInput`, `loadPerformance`, and `createFxRateFetcher` React Query date-map cache.                                                              |
| `src/lib/load.test.ts` (modify)                  | Unit tests for `accountId`, `assetMeta`, `fullNames`, `accountIds[]`, `loadPerformance`, and FX cache partial hits (Review Focus #5).                                                                                                                            |
| `src/pages/attribution-page.tsx` (modify)        | Wire `createFxRateFetcher(ctx.api, queryClient)` into `loadAttributionInput`.                                                                                                                                                                                    |
| `src/pages/attribution-page.test.tsx` (modify)   | Update `fakeLine` / `fakeResult` helpers to include new required `Components`, `LineResult`, and `AttributionResult` fields.                                                                                                                                     |

---

### Task 1: Optimize `splitAdjusted` & daily zero-quantity loop and pass `accountId`

**Files:**

- Modify: `src/lib/attribution/types.ts:4-31`
- Modify: `src/lib/attribution/attribute.ts:460-477`, `src/lib/attribution/attribute.ts:557-574`
- Modify: `src/lib/load.ts:130-155`
- Test: `src/lib/attribution/attribute.test.ts`, `src/lib/load.test.ts`

**Interfaces:**

- Consumes: existing `EngineActivity`, `PricePoint`, `attribute`, `loadAttributionInput`.
- Produces:
  - `EngineActivity.accountId?: string` (optional so existing pure engine tests remain valid).
  - `loadAttributionInput` populates `accountId: a.accountId` on every mapped `EngineActivity`.
  - Pre-sorted `splitAdjusted` and zero-quantity-guarded daily loop in `attribute`.

- [ ] **Step 1: Write the failing tests**

Add to `src/lib/attribution/attribute.test.ts`:

```ts
it('produces exact results when an asset is unheld for the first 200 days', () => {
  const start = '2025-01-01';
  const buyDay = addDays(start, 200);
  const end = addDays(start, 210);
  const r = run({
    start,
    end,
    activities: [
      act({ date: start, type: 'DEPOSIT', amount: '10000' }),
      act({ date: buyDay, type: 'BUY', assetId: 'LATE', quantity: '10', unitPrice: '100' }),
    ],
    quotes: { LATE: quotes('SGD', [start, 50], [buyDay, 100], [end, 110]) },
  });
  const late = line(r, 'asset:LATE');
  expect(late.startValue.toNumber()).toBe(0);
  expect(late.priceEffect.toNumber()).toBe(100);
  expect(late.endValue.toNumber()).toBe(1100);
  expect(r.averageCapital.toNumber()).toBe(10000);
});

it('handles multiple unadjusted splits with unsorted quote points', () => {
  const r = run({
    start: '2026-01-01',
    end: '2026-01-10',
    activities: [
      act({ date: '2026-01-01', type: 'BUY', assetId: 'S', quantity: '1', unitPrice: '400' }),
      act({ date: '2026-01-03', type: 'SPLIT', assetId: 'S', amount: '2' }),
      act({ date: '2026-01-06', type: 'SPLIT', assetId: 'S', amount: '2' }),
    ],
    quotes: {
      S: quotes('SGD', ['2026-01-10', 105], ['2026-01-01', 400], ['2026-01-06', 100], ['2026-01-03', 200]),
    },
  });
  const s = line(r, 'asset:S');
  expect(s.startValue.toNumber()).toBe(400);
  expect(s.endValue.toNumber()).toBe(420);
  expect(s.priceEffect.toNumber()).toBe(20);
});
```

Add to `src/lib/load.test.ts` (assert inside the existing `loadAttributionInput` activity-mapping test or a new `it`):

```ts
it('propagates accountId onto mapped EngineActivity entries', async () => {
  const { api, hostApi } = makeHostApi();
  api.activities.getAll.mockResolvedValue([makeActivity({ accountId: 'acct-42', assetId: 'AAPL', date: new Date(2026, 0, 5) })]);
  const base = await loadBase(hostApi);
  const loaded = await loadAttributionInput(hostApi, base, { start: '2026-01-01', end: '2026-01-10' }, async () => []);
  expect(loaded.input.activities[0].accountId).toBe('acct-42');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/lib/load.test.ts`
Expected: FAIL because `loaded.input.activities[0].accountId` is `undefined`.

- [ ] **Step 3: Implement `accountId`, single-sort `splitAdjusted`, and zero-quantity daily loop guard**

- In `src/lib/attribution/types.ts`, add `accountId?: string;` to `EngineActivity` (with JSDoc: `/** Source account id, used for Account and Account group rollups. */`).
- In `src/lib/load.ts:135-153`, include `accountId: a.accountId,` in the mapped `EngineActivity`.
- In `src/lib/attribution/attribute.ts:460-477`, guard `priceEffect`/`fxEffect` updates with `if (!q.isZero())` and guard `capital[i] = capital[i].plus(...)` with `if (!q.isZero())`. Keep `held[i] = !q.isZero()` and event iteration untouched.
- In `src/lib/attribution/attribute.ts:557-574`, sort `points` once (`const sorted = [...points].sort((x, y) => x.date.localeCompare(y.date));`), scan for `before` (last point with `p.date < date`) and `after` (first point with `p.date >= date`) without re-sorting per split, and map over `sorted` when adjusting.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/attribution/attribute.test.ts src/lib/load.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/attribution/types.ts src/lib/attribution/attribute.ts src/lib/load.ts src/lib/attribution/attribute.test.ts src/lib/load.test.ts
git commit -m "perf(engine): single-sort splits, skip zero-qty days, pass accountId"
```

---

### Task 2: Add unhandled Wealthfolio activity types

**Files:**

- Modify: `src/lib/attribution/types.ts:4-11`
- Modify: `src/lib/attribution/attribute.ts:31-62`, `src/lib/attribution/attribute.ts:66-87`, `src/lib/attribution/attribute.ts:131-164`, `src/lib/attribution/attribute.ts:307-408`
- Test: `src/lib/attribution/attribute.test.ts`

**Interfaces:**

- Consumes: `EngineActivity`, `sameInstantRank`, `activeAssetIds`, `bookActivity`.
- Produces: engine support for:
  - `CONVERSION_IN` / `CONVERSION_OUT` (cash and security conversions, `external: true` so FX/swap spreads reconcile cleanly; security transfer/conversion fee booked as negative income on asset paid from cash).
  - Cash-settled `ADJUSTMENT` with `OPTION_EXERCISE` / `OPTION_ASSIGNMENT` (non-zero `amount`).
  - `ADJUSTMENT` with `RETURN_OF_CAPITAL` (same flow booking as `DIVIDEND` + `RETURN_OF_CAPITAL`).
  - `ADJUSTMENT` with `NOTIONAL_DISTRIBUTION` (tax-basis-only no-op; no `"Ignored"` warning).
  - `LIABILITY_INTEREST_ACCRUAL` (cost/negative income, whether `type === 'INTEREST'` or `type === 'ADJUSTMENT'` with subtype `LIABILITY_INTEREST_ACCRUAL`).
  - `LIABILITY_PRINCIPAL_PAYMENT` (external cash flow reducing/moving cash, no income).

- [ ] **Step 1: Write the failing tests**

Add to `src/lib/attribution/attribute.test.ts`:

```ts
describe('extended Wealthfolio activity types', () => {
  it('reconciles same-day CONVERSION_OUT + CONVERSION_IN with FX spread vs close rates', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000', currency: 'USD' }),
        act({ date: D1, type: 'CONVERSION_OUT', amount: '1000', currency: 'USD' }),
        act({ date: D1, type: 'CONVERSION_IN', amount: '1320', currency: 'SGD' }),
      ],
      fxToBase: {
        USD: [
          { date: D0, value: 1.35 },
          { date: D1, value: 1.34 },
        ],
      },
    });
    expect(line(r, 'cash:USD').endValue.toNumber()).toBe(0);
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(1320);
    expect(r.warnings).toEqual([]);
  });

  it('handles security CONVERSION_OUT/CONVERSION_IN with fee', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '100' }),
        act({ date: D0, type: 'BUY', assetId: 'OLD', quantity: '10', unitPrice: '10' }),
        act({ date: D1, type: 'CONVERSION_OUT', assetId: 'OLD', quantity: '10', fee: '5' }),
        act({ date: D1, type: 'CONVERSION_IN', assetId: 'NEW', quantity: '20' }),
      ],
      quotes: {
        OLD: quotes('SGD', [D0, 10], [D1, 10]),
        NEW: quotes('SGD', [D1, 5]),
      },
    });
    expect(line(r, 'asset:OLD').endValue.toNumber()).toBe(0);
    expect(line(r, 'asset:OLD').income.toNumber()).toBe(-5);
    expect(line(r, 'asset:NEW').endValue.toNumber()).toBe(100);
    expect(r.warnings).toEqual([]);
  });

  it('closes a short option on cash-settled OPTION_ASSIGNMENT and debits cash', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'SELL', subtype: 'SELL_TO_OPEN', assetId: 'PUT1', quantity: '1', unitPrice: '2' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'OPTION_ASSIGNMENT', assetId: 'PUT1', quantity: '1', amount: '500' }),
      ],
      multipliers: { PUT1: '100' },
      quotes: { PUT1: quotes('SGD', [D0, 2], [D1, 5]) },
    });
    const opt = line(r, 'asset:PUT1');
    expect(opt.endValue.toNumber()).toBe(0);
    expect(opt.netFlows.toNumber()).toBe(500);
    expect(opt.priceEffect.toNumber()).toBe(-300);
    expect(line(r, 'cash:SGD').endValue.toNumber()).toBe(700);
    expect(r.warnings).toEqual([]);
  });

  it('excludes pre-start cash-settled OPTION_EXERCISE positions in activeAssetIds', () => {
    const acts = [
      act({ date: '2025-12-01', type: 'BUY', assetId: 'CALL1', quantity: '1', unitPrice: '2' }),
      act({ date: '2025-12-20', type: 'ADJUSTMENT', subtype: 'OPTION_EXERCISE', assetId: 'CALL1', quantity: '1', amount: '400' }),
    ];
    expect(activeAssetIds(acts, D0, D1, { CALL1: '100' })).toEqual([]);
  });

  it('handles ADJUSTMENT RETURN_OF_CAPITAL, NOTIONAL_DISTRIBUTION, LIABILITY_INTEREST_ACCRUAL, and LIABILITY_PRINCIPAL_PAYMENT', () => {
    const r = run({
      activities: [
        act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
        act({ date: D0, type: 'BUY', assetId: 'REIT', quantity: '100', unitPrice: '10' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', assetId: 'REIT', amount: '50' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', assetId: 'REIT', amount: '20' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'LIABILITY_INTEREST_ACCRUAL', amount: '15' }),
        act({ date: D1, type: 'ADJUSTMENT', subtype: 'LIABILITY_PRINCIPAL_PAYMENT', amount: '200' }),
      ],
      quotes: { REIT: quotes('SGD', [D0, 10], [D1, 9.5]) },
    });
    expect(line(r, 'asset:REIT').netFlows.toNumber()).toBe(-50);
    expect(line(r, 'asset:REIT').income.toNumber()).toBe(0);
    expect(line(r, 'cash:SGD').income.toNumber()).toBe(-15);
    expect(line(r, 'cash:SGD').netFlows.toNumber()).toBe(50 - 200);
    expect(r.warnings).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/lib/attribution/attribute.test.ts`
Expected: FAIL with `"Ignored ..."` warnings and unclosed positions.

- [ ] **Step 3: Implement the new activity handlers in `src/lib/attribution/attribute.ts`**

- Update `EngineActivity` JSDoc in `src/lib/attribution/types.ts` to document `CONVERSION_IN`, `CONVERSION_OUT`, cash-settled `OPTION_EXERCISE`/`OPTION_ASSIGNMENT`, `ADJUSTMENT` + `RETURN_OF_CAPITAL`/`NOTIONAL_DISTRIBUTION`, `LIABILITY_INTEREST_ACCRUAL`, and `LIABILITY_PRINCIPAL_PAYMENT`.
- Add `'CONVERSION_IN'` to `INBOUND`.
- In `sameInstantRank`: return `1` for `'CONVERSION_IN'`, `3` for `'CONVERSION_OUT'`, `4` for `OPTION_CLOSE_SUBTYPES`, `2` for other `'ADJUSTMENT'`.
- Define `isOptionSettlement(type, subtype)` matching `type === 'ADJUSTMENT' && !!subtype && OPTION_CLOSE_SUBTYPES.has(subtype)` — use it in both `activeAssetIds` (so pre-`start` cash-settled option closures reduce `openingQty`) and `bookActivity`.
- Add `'CONVERSION_IN'` and `'CONVERSION_OUT'` to the position-delta check in `activeAssetIds` and to the `DEPOSIT`/`WITHDRAWAL`/`TRANSFER_IN`/`TRANSFER_OUT` branch in `bookActivity` (preserving `external: true` and fee handling).
- For cash-settled `OPTION_EXERCISE` / `OPTION_ASSIGNMENT` (where `amount.gt(0)`): compute `cashSigned = rawAmount.lt(0) ? rawAmount : held.gt(0) ? amount : amount.neg()`; add asset `{ dq: expired.times(-held.s), kind: 'flow', amount: cashSigned.neg() }` and cash `{ dq: cashSigned, kind: 'flow', amount: cashSigned }`. When `amount.isZero()`, keep the existing zero-proceeds flow. (Note: `held.isZero()` edge case: `expired` is `0`, `dq` is `0`, avoid adding NaN/wrong sign by checking `!held.isZero()` before negating `-held.s`.)
- In `case 'ADJUSTMENT':`:
  - `subtype === 'RETURN_OF_CAPITAL' && a.assetId`: mirror `DIVIDEND` + `RETURN_OF_CAPITAL` (`net = finalCash(q.times(p).minus(costs))`, asset `{ dq: ZERO, kind: 'flow', amount: net.neg() }`, cash `{ dq: net, kind: 'flow', amount: net }`).
  - `subtype === 'NOTIONAL_DISTRIBUTION'`: `return;` (no-op, no warning).
  - `subtype === 'LIABILITY_INTEREST_ACCRUAL'`: `const net = (amount.isZero() ? costs : amount).neg();` booked to `cash()` (or `asset` + `cash()` if `a.assetId`) as income with negative sign.
  - `subtype === 'LIABILITY_PRINCIPAL_PAYMENT'`: `const value = rawAmount.lt(0) ? rawAmount : amount.neg();` booked to `cash()` as `{ dq: value, kind: 'flow', amount: value, external: true }`.
- Also treat `a.type === 'INTEREST' && subtype === 'LIABILITY_INTEREST_ACCRUAL'` as `isCost` in the existing `DIVIDEND`/`INTEREST`/`CREDIT`/`FEE`/`TAX` branch.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/attribution/attribute.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/attribution/types.ts src/lib/attribution/attribute.ts src/lib/attribution/attribute.test.ts
git commit -m "feat(engine): support conversions, cash-settled options, ROC/notional, and liabilities"
```

---

### Task 3: Break out `grossIncome` and `feesAndTaxes` on `Components`

**Files:**

- Modify: `src/lib/attribution/types.ts:59-76`
- Modify: `src/lib/attribution/attribute.ts:12-21`, `src/lib/attribution/attribute.ts:329-390`, `src/lib/attribution/attribute.ts:455-530`
- Modify: `src/pages/attribution-page.test.tsx:28-78`
- Test: `src/lib/attribution/attribute.test.ts`

**Interfaces:**

- Consumes: `Components`, `Ev`, `bookActivity`, `attribute`.
- Produces:
  - `Components.grossIncome: Decimal`
  - `Components.feesAndTaxes: Decimal` (negative for charges, positive for `FEE_REFUND` / `TAX_REFUND`; invariant: `grossIncome.plus(feesAndTaxes).equals(income)` on every line and `total`).

- [ ] **Step 1: Write the failing tests**

Add to `src/lib/attribution/attribute.test.ts`:

```ts
it('separates grossIncome from feesAndTaxes across dividends, withholding tax, ADR fees, credit-card interest, and refunds', () => {
  const r = run({
    activities: [
      act({ date: D0, type: 'DEPOSIT', amount: '1000' }),
      act({ date: D0, type: 'BUY', assetId: 'ADR', quantity: '10', unitPrice: '100' }),
      act({ date: D1, type: 'DIVIDEND', assetId: 'ADR', amount: '50' }),
      act({ date: D1, type: 'TAX', assetId: 'ADR', amount: '7.5' }),
      act({ date: D1, type: 'FEE', assetId: 'ADR', amount: '2.5' }),
      act({ date: D1, type: 'CREDIT', subtype: 'FEE_REFUND', assetId: 'ADR', amount: '1' }),
      act({ date: D1, type: 'TAX', amount: '4' }),
      act({ date: D1, type: 'CREDIT', subtype: 'TAX_REFUND', amount: '1' }),
      act({ date: D1, type: 'INTEREST', accountType: 'CREDIT_CARD', amount: '6' }),
    ],
    quotes: { ADR: quotes('SGD', [D0, 100], [D1, 100]) },
  });
  const adr = line(r, 'asset:ADR');
  expect(adr.grossIncome.toNumber()).toBe(50);
  expect(adr.feesAndTaxes.toNumber()).toBe(-9);
  expect(adr.income.toNumber()).toBe(41);

  const cash = line(r, 'cash:SGD');
  expect(cash.grossIncome.toNumber()).toBe(0);
  expect(cash.feesAndTaxes.toNumber()).toBe(-9);
  expect(cash.income.toNumber()).toBe(-9);

  expect(r.total.grossIncome.toNumber()).toBe(50);
  expect(r.total.feesAndTaxes.toNumber()).toBe(-18);
  expect(r.total.income.toNumber()).toBe(32);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test src/lib/attribution/attribute.test.ts`
Expected: FAIL because `grossIncome` / `feesAndTaxes` are `undefined`.

- [ ] **Step 3: Implement `grossIncome` and `feesAndTaxes`**

- Add `grossIncome: Decimal;` and `feesAndTaxes: Decimal;` to `Components` in `src/lib/attribution/types.ts`.
- Add `incomeCategory?: 'gross' | 'feeTax';` to internal `Ev` in `src/lib/attribution/attribute.ts`.
- Classify every `kind: 'income'` event in `bookActivity`:
  - `isFeeTax`: `isCost` (`FEE`, `TAX`, credit-card `INTEREST`, `LIABILITY_INTEREST_ACCRUAL`), security transfer/conversion fees (`fee.gt(0)`), or `a.type === 'CREDIT' && (subtype === 'FEE_REFUND' || subtype === 'TAX_REFUND')`.
  - Set `incomeCategory: isFeeTax ? 'feeTax' : 'gross'`.
- In the line accumulation loop, accumulate `feesAndTaxes` when `ev.incomeCategory === 'feeTax'`, otherwise `grossIncome`, and always add `v` to `income`.
- Include `'grossIncome'` and `'feesAndTaxes'` in `totalOf(...)` on `result.total`.
- Update `fakeLine` and `fakeResult` in `src/pages/attribution-page.test.tsx:28-78` to default `grossIncome: ZERO` and `feesAndTaxes: ZERO`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/attribution/attribute.test.ts src/pages/attribution-page.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/attribution/types.ts src/lib/attribution/attribute.ts src/lib/attribution/attribute.test.ts src/pages/attribution-page.test.tsx
git commit -m "feat(engine): separate grossIncome and feesAndTaxes on attribution components"
```

---

### Task 4: Emit cumulative `daily` series and per-line weight, standalone return, prices, and `closed`

**Files:**

- Modify: `src/lib/attribution/types.ts:59-98`
- Modify: `src/lib/attribution/attribute.ts:422-548`
- Modify: `src/pages/attribution-page.test.tsx:28-78`
- Test: `src/lib/attribution/attribute.test.ts`

**Interfaces:**

- Consumes: `Components`, `LineResult`, `AttributionResult`, `attribute`.
- Produces:
  - `export interface DailyPoint { date: string; priceEffect: Decimal; fxEffect: Decimal; income: Decimal; gain: Decimal; value: Decimal; }`
  - `export interface PortfolioDailyPoint extends DailyPoint { externalFlows: Decimal; }`
  - New fields on `LineResult`:
    - `averageCapital: Decimal;`
    - `averageWeightPct: Decimal | null;`
    - `standaloneReturnPct: Decimal | null;`
    - `startPrice: Decimal | null;` (local-currency price on `start`, `null` for cash or unpriced)
    - `endPrice: Decimal | null;` (local-currency price on `end`, `null` for cash or unpriced)
    - `closed: boolean;` (`kind === 'asset' && endQty.isZero()`)
    - `daily: DailyPoint[];` (length `n`, covering `start..end`, index `0` has zero cumulative effects and `value = startValue`)
  - New field on `AttributionResult`:
    - `daily: PortfolioDailyPoint[];` (length `n`, covering `start..end`, where `daily[n - 1]` matches `total.priceEffect`, `total.fxEffect`, `total.income`, `total.gain`, `total.endValue`, `total.externalFlows`).

- [ ] **Step 1: Write the failing tests**

Add to `src/lib/attribution/attribute.test.ts`:

```ts
it('emits cumulative daily series matching totals and per-line weight, standalone return, prices, and closed flag', () => {
  const r = run({
    end: D2,
    activities: [
      act({ date: D0, type: 'DEPOSIT', amount: '10000' }),
      act({ date: D0, type: 'BUY', assetId: 'A', quantity: '60', unitPrice: '100' }),
      act({ date: D0, type: 'BUY', assetId: 'B', quantity: '100', unitPrice: '40' }),
      act({ date: D1, type: 'SELL', assetId: 'B', quantity: '100', unitPrice: '36' }),
    ],
    quotes: {
      A: quotes('SGD', [D0, 100], [D1, 105], [D2, 110]),
      B: quotes('SGD', [D0, 40], [D1, 36], [D2, 30]),
    },
  });
  expect(r.daily).toHaveLength(3);
  expect(r.daily[0].gain.toNumber()).toBe(0);
  expect(r.daily[2].priceEffect.toNumber()).toBe(r.total.priceEffect.toNumber());
  expect(r.daily[2].fxEffect.toNumber()).toBe(r.total.fxEffect.toNumber());
  expect(r.daily[2].income.toNumber()).toBe(r.total.income.toNumber());
  expect(r.daily[2].gain.toNumber()).toBe(r.total.gain.toNumber());
  expect(r.daily[2].value.toNumber()).toBe(r.total.endValue.toNumber());
  expect(r.daily[2].externalFlows.toNumber()).toBe(r.total.externalFlows.toNumber());

  const a = line(r, 'asset:A');
  const b = line(r, 'asset:B');
  expect(a.closed).toBe(false);
  expect(b.closed).toBe(true);
  expect(a.startPrice?.toNumber()).toBe(100);
  expect(a.endPrice?.toNumber()).toBe(110);
  expect(a.standaloneReturnPct?.toNumber()).toBeCloseTo(10, 6);
  expect(b.standaloneReturnPct?.toNumber()).toBeCloseTo(-20, 6);
  const weightSum = r.lines.reduce((acc, l) => acc + l.averageWeightPct!.toNumber(), 0);
  expect(weightSum).toBeCloseTo(100, 10);

  const cash = line(r, 'cash:SGD');
  expect(cash.startPrice).toBeNull();
  expect(cash.endPrice).toBeNull();
  expect(cash.closed).toBe(false);
});

it('sets standaloneReturnPct to null for short or zero-average-capital lines and sums weights to 100 across late-entry assets', () => {
  const start = '2025-01-01';
  const buyDay = addDays(start, 200);
  const end = addDays(start, 210);
  const r = run({
    start,
    end,
    activities: [
      act({ date: start, type: 'DEPOSIT', amount: '10000' }),
      act({ date: start, type: 'SELL', subtype: 'SELL_TO_OPEN', assetId: 'SHORT', quantity: '10', unitPrice: '50' }),
      act({ date: buyDay, type: 'BUY', assetId: 'LATE', quantity: '10', unitPrice: '100' }),
    ],
    quotes: {
      SHORT: quotes('SGD', [start, 50], [end, 45]),
      LATE: quotes('SGD', [start, 50], [buyDay, 100], [end, 110]),
    },
  });
  expect(line(r, 'asset:SHORT').standaloneReturnPct).toBeNull();
  const weightSum = r.lines.reduce((acc, l) => acc + l.averageWeightPct!.toNumber(), 0);
  expect(weightSum).toBeCloseTo(100, 10);
  expect(r.daily).toHaveLength(211);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/lib/attribution/attribute.test.ts`
Expected: FAIL because `r.daily`, `line.averageWeightPct`, `line.standaloneReturnPct`, `line.closed`, `line.startPrice`, `line.endPrice` are undefined.

- [ ] **Step 3: Implement daily cumulative series and per-line metrics**

- Add `DailyPoint`, `PortfolioDailyPoint`, and the new fields on `LineResult` and `AttributionResult` in `src/lib/attribution/types.ts`.
- In `src/lib/attribution/attribute.ts`:
  - Allocate `dailyPrice = Array<Decimal>(n).fill(ZERO)`, `dailyFx = ...`, `dailyIncome = ...`, `dailyExternalFlows = ...` at portfolio level.
  - Inside each line loop: track `lineCapitalSum` (summing start-of-day line value `prevVal` for `i = 1..n-1`; `prevVal` is `ZERO` when `prevQ.isZero()` so the zero-qty guard stays intact) and push `lineDaily[i]` with cumulative `priceEffect`, `fxEffect`, `income`, `gain`, and end-of-day `value`.
  - Keep `if (q.isZero() && byDay.size === 0) continue;` and `if ([startValue, endValue, netFlows, income, gain].every((d) => d.isZero())) continue;` before folding the kept line's daily cumulative effects into the portfolio's `dailyPrice`/`dailyFx`/`dailyIncome`. (Wait: fold `dailyExternalFlows` from every line's events or keep `dailyExternalFlows` per day alongside `externalFlows` so skipped lines can't drop flows — same as current `externalFlows` loop.)
  - After computing `averageCapital`:
    - `lineAvgCap = n > 1 ? lineCapitalSum.div(n - 1) : ZERO`
    - `averageWeightPct = averageCapital.lte(0) ? null : lineAvgCap.div(averageCapital).times(100)`
    - `standaloneReturnPct = lineAvgCap.lte(0) ? null : gain.div(lineAvgCap).times(100)`
    - `startPrice = l.kind === 'asset' && filled ? P[0] : null`
    - `endPrice = l.kind === 'asset' && filled ? P[n - 1] : null`
    - `closed = l.kind === 'asset' && q.isZero()`
  - Build `daily: PortfolioDailyPoint[]` of length `n` combining `days[i]`, cumulative `dailyPrice[i]`, `dailyFx[i]`, `dailyIncome[i]`, their sum `gain`, `capital[i]` as `value`, and cumulative `dailyExternalFlows[i]` as `externalFlows`.
- Update `fakeLine` and `fakeResult` in `src/pages/attribution-page.test.tsx:28-78` with default values (`averageCapital: D(100)`, `averageWeightPct: D(10)`, `standaloneReturnPct: ZERO`, `startPrice: D(100)`, `endPrice: D(100)`, `closed: false`, `daily: []`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/attribution/attribute.test.ts src/pages/attribution-page.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/attribution/types.ts src/lib/attribution/attribute.ts src/lib/attribution/attribute.test.ts src/pages/attribution-page.test.tsx
git commit -m "feat(engine): emit cumulative daily series, weights, standalone returns, and prices"
```

---

### Task 5: Add FX rate date-map cache, `assetMeta`/`fullNames`, `accountIds[]`, and full `PerformanceMetricsSummary`

**Files:**

- Modify: `src/lib/load.ts:67-250`
- Modify: `src/pages/attribution-page.tsx:271-293`
- Test: `src/lib/load.test.ts`

**Interfaces:**

- Consumes: `QueryClient` from `@tanstack/react-query`, `HostAPI` from `@wealthfolio/addon-sdk`, `daysBetween` from `./attribution/series`.
- Produces:
  - `export interface AssetMeta { instrumentType?: string | null; kind?: string | null; }`
  - `export interface PerformanceMetricsSummary { twr: number | null; annualizedTwr: number | null; irr: number | null; annualizedIrr: number | null; volatility: number | null; maxDrawdown: number | null; peakDate: string | null; troughDate: string | null; recoveryDate: string | null; }`
  - `BaseData.assetMeta: Record<string, AssetMeta>`
  - `LoadedInput.fullNames: Record<string, string>` (only populated when `assetName` is non-empty and differs from `names[assetId]`)
  - `LoadedInput.performance: PerformanceMetricsSummary | null` (and `LoadedInput.twr: number | null` retained as `performance?.twr ?? null`)
  - `export type FxRateFetcher = (fromCurrency: string, toCurrency: string, dates: string[]) => Promise<Array<{ date: string; rate: number | null; error: string | null }>>`
  - `export function createFxRateFetcher(api: HostAPI, queryClient: QueryClient): FxRateFetcher`
    - Stores `Record<string, { rate: number | null; error: string | null }>` under query key `['portfolio-insights', 'attribution', 'fx', toCurrency, fromCurrency]` with `staleTime: 5 * 60_000`.
    - Only queries `api.exchangeRates.getRatesForDates` for dates missing from the cached map (in `FX_CHUNK = 500` batches with `IPC_CONCURRENCY = 8`), merges successful results back into the cache (`queryClient.setQueryData`), and returns results for the requested `dates` in order.
  - `export async function loadPerformance(api: HostAPI, accountIds: string[], start: string, end: string): Promise<PerformanceMetricsSummary | null>` (keep `loadTwr` exported as a thin wrapper returning `(await loadPerformance(...))?.twr ?? null` for backwards compatibility).
  - `loadAttributionInput(api, base, opts: { accountId?: string; accountIds?: string[]; start: string | null; end: string }, getHistory, getFxRates?: FxRateFetcher)` — when `opts.accountIds` is provided (non-empty array), filter activities and accounts to that set; else fall back to `opts.accountId`. When `getFxRates` is omitted, fetch directly via `api.exchangeRates.getRatesForDates` (preserving existing callers/tests).

- [ ] **Step 1: Write the failing tests**

Add to `src/lib/load.test.ts`:

```ts
describe('createFxRateFetcher', () => {
  it('fetches only missing dates when expanding from 1M to 1Y and clears on attribution invalidation', async () => {
    const { api, hostApi, queryClient } = makeHostApi();
    api.exchangeRates.getRatesForDates.mockImplementation(async (pairs) => pairs.map((p) => ({ ...p, rate: 1.35, error: null })));
    const fetcher = createFxRateFetcher(hostApi, queryClient);

    const jan = ['2026-01-05', '2026-01-06'];
    const r1 = await fetcher('USD', 'SGD', jan);
    expect(r1).toHaveLength(2);
    expect(api.exchangeRates.getRatesForDates).toHaveBeenCalledTimes(1);

    const expanded = ['2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06'];
    const r2 = await fetcher('USD', 'SGD', expanded);
    expect(r2.map((x) => x.date)).toEqual(expanded);
    const secondCallPairs = api.exchangeRates.getRatesForDates.mock.calls[1][0];
    expect(secondCallPairs.map((p) => p.date)).toEqual(['2026-01-03', '2026-01-04']);

    await queryClient.invalidateQueries({ queryKey: ['portfolio-insights', 'attribution'] });
    const r3 = await fetcher('USD', 'SGD', jan);
    expect(r3).toHaveLength(2);
    expect(api.exchangeRates.getRatesForDates).toHaveBeenCalledTimes(3);
  });
});

it('extracts full PerformanceMetricsSummary, assetMeta, fullNames, and filters by accountIds[]', async () => {
  const { api, hostApi } = makeHostApi();
  api.accounts.getAll.mockResolvedValue([makeAccount({ id: 'a1' }), makeAccount({ id: 'a2' }), makeAccount({ id: 'a3' })]);
  api.activities.getAll.mockResolvedValue([
    makeActivity({ accountId: 'a1', assetId: 'AAPL', assetSymbol: 'AAPL', assetName: 'Apple Inc.', date: new Date(2026, 0, 5) }),
    makeActivity({ accountId: 'a2', assetId: 'MSFT', assetSymbol: 'MSFT', assetName: 'Microsoft Corp.', date: new Date(2026, 0, 5) }),
    makeActivity({ accountId: 'a3', assetId: 'GOOG', assetSymbol: 'GOOG', assetName: 'Alphabet Inc.', date: new Date(2026, 0, 5) }),
  ]);
  api.performance.calculateSummary.mockResolvedValue({
    returns: { twr: 0.12, annualizedTwr: 0.11, irr: 0.1, annualizedIrr: 0.09 },
    risk: { volatility: 0.15, maxDrawdown: -0.08, peakDate: '2026-01-02', troughDate: '2026-01-10', recoveryDate: null },
  } as Awaited<ReturnType<typeof hostApi.performance.calculateSummary>>);

  const base = await loadBase(hostApi);
  expect(base.assetMeta.AAPL).toEqual({ instrumentType: 'EQUITY', kind: 'INVESTMENT' });

  const loaded = await loadAttributionInput(
    hostApi,
    base,
    { accountIds: ['a1', 'a2'], start: '2026-01-01', end: '2026-01-10' },
    async () => [],
  );
  expect(loaded.accountIds).toEqual(['a1', 'a2']);
  expect(loaded.fullNames.AAPL).toBe('Apple Inc.');
  expect(loaded.twr).toBe(0.12);
  expect(loaded.performance).toEqual({
    twr: 0.12,
    annualizedTwr: 0.11,
    irr: 0.1,
    annualizedIrr: 0.09,
    volatility: 0.15,
    maxDrawdown: -0.08,
    peakDate: '2026-01-02',
    troughDate: '2026-01-10',
    recoveryDate: null,
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/lib/load.test.ts`
Expected: FAIL because `createFxRateFetcher` is not exported and `assetMeta` / `fullNames` / `performance` are missing.

- [ ] **Step 3: Implement in `src/lib/load.ts` and wire in `src/pages/attribution-page.tsx`**

- In `src/lib/load.ts`:
  - Import `type { QueryClient } from '@tanstack/react-query'`.
  - Populate `assetMeta[id] = { instrumentType: asset.instrumentType ?? null, kind: asset.kind ?? null }` in `loadBase`.
  - Implement `loadPerformance` calling `api.performance.calculateSummary(args)` and mapping `returns` + `risk` (handling missing `risk` safely via `r.risk?.volatility ?? null`). Keep `loadTwr` delegating to `loadPerformance`.
  - Implement `createFxRateFetcher(api, queryClient)` checking `queryClient.getQueryState` / `isInvalidated` and `staleTime: 5 * 60_000` so invalidated queries refetch all requested dates, while fresh cache entries fetch only missing dates and merge cleanly into a new object stored via `queryClient.setQueryData`. Only cache entries where `r.rate != null` (do not permanently poison the cache with transient `null`/error responses).
  - Support `accountIds?: string[]` in `loadAttributionInput` (taking precedence over `accountId` when defined), populate `fullNames` whenever `a.assetName && a.assetName !== names[a.assetId]`, and pass `getFxRates` through `fetchRates`.
- In `src/pages/attribution-page.tsx:275-292`, create `const fxFetcher = useMemo(() => createFxRateFetcher(ctx.api, queryClient), [ctx.api, queryClient]);` and pass it as the 5th argument to `loadAttributionInput`.

- [ ] **Step 4: Run full verification suite**

Run: `pnpm type-check && pnpm lint && pnpm test:coverage && pnpm bundle && pnpm run verify:bundle`
Expected: all checks exit 0, coverage gates pass, bundle verification passes.

- [ ] **Step 5: Commit**

```bash
git add src/lib/load.ts src/lib/load.test.ts src/pages/attribution-page.tsx
git commit -m "feat(load): cache FX rates across periods, expose assetMeta, fullNames, and performance summary"
```
