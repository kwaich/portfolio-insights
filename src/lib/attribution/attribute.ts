import Decimal from 'decimal.js';
import { daysBetween, diffDays, fillDaily } from './series';
import type {
  AttributionInput,
  AttributionResult,
  Components,
  DailyPoint,
  EngineActivity,
  Gap,
  LineResult,
  PortfolioDailyPoint,
  PricePoint,
} from './types';

/** Max |residual| in base currency for a reconciliation to pass. */
const TOLERANCE = new Decimal('0.01');

const ZERO = new Decimal(0);
const num = (v?: string | null) => new Decimal(v == null || v === '' ? 0 : v);
const sum = (xs: Decimal[]) => xs.reduce((a, b) => a.plus(b), ZERO);

interface Ev {
  date: string;
  /** Quantity change, in split-adjusted units (cash lines: currency units). */
  dq: Decimal;
  kind: 'flow' | 'income';
  /** Cash value in `ccy`; omitted = valued at that day's market price (security transfers). */
  amount?: Decimal;
  ccy: string;
  external?: boolean;
  incomeCategory?: 'gross' | 'feeTax';
}

interface Line {
  kind: 'asset' | 'cash';
  id: string;
  currency: string;
  events: Ev[];
  tradePrices: PricePoint[];
}

const INBOUND = new Set(['DEPOSIT', 'TRANSFER_IN', 'CONVERSION_IN']);
const BUY_CLOSE_SUBTYPES = new Set([
  'BTC',
  'BUY_TO_CLOSE',
  'BUY_CLOSE',
  'CLOSE_BUY',
  'BUY_TO_COVER',
  'BUY_COVER',
  'COVER_SHORT',
  'POSITION_CLOSE',
]);
const SELL_OPEN_SUBTYPES = new Set([
  'STO',
  'SELL_TO_OPEN',
  'SELL_OPEN',
  'OPEN_SELL',
  'SELL_SHORT',
  'SHORT_SELL',
  'SELL_SHORT_TO_OPEN',
  'POSITION_OPEN',
]);
const OPTION_CLOSE_SUBTYPES = new Set(['OPTION_EXPIRY', 'OPTION_EXPIRE', 'OPTION_EXERCISE', 'OPTION_ASSIGNMENT']);

const isReinvestedIncome = (type: string, subtype?: string) =>
  (type === 'DIVIDEND' && (subtype === 'DRIP' || subtype === 'DIVIDEND_IN_KIND')) || (type === 'INTEREST' && subtype === 'STAKING_REWARD');

const isOptionSettlement = (type: string, subtype?: string) => type === 'ADJUSTMENT' && !!subtype && OPTION_CLOSE_SUBTYPES.has(subtype);

// Mirrors Wealthfolio's `same_instant_rank` (normalize.rs): splits -> openings/inflows ->
// mid-lifecycle adjustments -> outflows/sells -> option closures (so even unmarked same-day
// short opens run before OPTION_EXPIRY).
function sameInstantRank(a: EngineActivity): number {
  const subtype = normSubtype(a.subtype);
  switch (a.type) {
    case 'SPLIT':
      return 0;
    case 'DIVIDEND':
      return subtype === 'RETURN_OF_CAPITAL' ? 2 : 1;
    case 'DEPOSIT':
    case 'CREDIT':
    case 'INTEREST':
    case 'TRANSFER_IN':
    case 'CONVERSION_IN':
      return 1;
    case 'BUY':
      return subtype && BUY_CLOSE_SUBTYPES.has(subtype) ? 3 : 1;
    case 'SELL':
      return subtype && SELL_OPEN_SUBTYPES.has(subtype) ? 1 : 3;
    case 'ADJUSTMENT':
      return subtype && OPTION_CLOSE_SUBTYPES.has(subtype) ? 4 : 2;
    case 'CONVERSION_OUT':
    default:
      return 3;
  }
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function compareActivities(x: EngineActivity, y: EngineActivity): number {
  return (
    cmp(x.date, y.date) ||
    cmp(x.timestamp ?? '', y.timestamp ?? '') ||
    sameInstantRank(x) - sameInstantRank(y) ||
    cmp(x.createdAt ?? '', y.createdAt ?? '') ||
    cmp(x.id ?? '', y.id ?? '')
  );
}

// Splits are read as Wealthfolio reads them: ratio = amount, else quantity; rows for one asset
// within a day of each other are one split (e.g. the same split recorded in two accounts).
function extractSplits(sorted: EngineActivity[], warnings?: string[]) {
  const splits = new Map<string, { date: string; ratio: Decimal }[]>();
  for (const a of sorted) {
    if (a.type !== 'SPLIT' || !a.assetId) continue;
    const ratio = num(a.amount).gt(0) ? num(a.amount) : num(a.quantity).abs();
    if (ratio.lte(0)) {
      warnings?.push(`Ignored split on ${a.date} for ${a.assetId}: no positive ratio`);
      continue;
    }
    const list = splits.get(a.assetId) ?? [];
    const last = list[list.length - 1];
    if (!last || diffDays(last.date, a.date) > 1) splits.set(a.assetId, [...list, { date: a.date, ratio }]);
  }
  return splits;
}

const splitFactorOf = (splits: Map<string, { date: string; ratio: Decimal }[]>, assetId: string, date: string) =>
  (splits.get(assetId) ?? []).filter((s) => s.date > date).reduce((f, s) => f.times(s.ratio), new Decimal(1));

const assetMultiplier = (multipliers: Record<string, string> | undefined, assetId?: string | null) => {
  const m = num(assetId ? multipliers?.[assetId] : null);
  return m.gt(0) ? m : new Decimal(1);
};

/**
 * Asset ids that are held at `start` or have non-SPLIT activity in `(start, end]`.
 * Lets the loader skip quote history fetches for positions fully closed before `start`.
 */
export function activeAssetIds(activities: EngineActivity[], start: string, end: string, multipliers?: Record<string, string>): string[] {
  const sorted = activities.filter((a) => a.date <= end).sort(compareActivities);
  const splits = extractSplits(sorted);
  const openingQty = new Map<string, Decimal>();
  const inPeriod = new Set<string>();

  for (const a of sorted) {
    if (!a.assetId || a.type === 'SPLIT') continue;
    if (a.date > start) {
      inPeriod.add(a.assetId);
      continue;
    }
    const q = num(a.quantity).abs().times(assetMultiplier(multipliers, a.assetId));
    const f = splitFactorOf(splits, a.assetId, a.date);
    const held = openingQty.get(a.assetId) ?? ZERO;
    const subtype = normSubtype(a.subtype);
    let dq = ZERO;
    if (a.type === 'BUY') dq = q.times(f);
    else if (a.type === 'SELL') dq = q.times(f).neg();
    else if (isReinvestedIncome(a.type, subtype) && q.gt(0)) dq = q.times(f);
    else if (
      (a.type === 'DEPOSIT' ||
        a.type === 'WITHDRAWAL' ||
        a.type === 'TRANSFER_IN' ||
        a.type === 'TRANSFER_OUT' ||
        a.type === 'CONVERSION_IN' ||
        a.type === 'CONVERSION_OUT') &&
      !q.isZero()
    ) {
      dq = q.times(f).times(INBOUND.has(a.type) ? 1 : -1);
    } else if (isOptionSettlement(a.type, subtype) && !held.isZero()) {
      const expired = Decimal.min(!q.isZero() ? q.times(f) : held.abs(), held.abs());
      dq = expired.times(-held.s);
    }
    if (!dq.isZero()) openingQty.set(a.assetId, held.plus(dq));
  }

  const ids = new Set<string>(inPeriod);
  for (const [id, qty] of openingQty) if (!qty.isZero()) ids.add(id);
  return [...ids];
}

const MINOR_UNIT_DIGITS: Record<string, number> = {
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  UYI: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  CLF: 4,
  UYW: 4,
  BTC: 8,
  ETH: 8,
  XRP: 8,
  LTC: 8,
  BCH: 8,
  ADA: 8,
  DOT: 8,
  LINK: 8,
  XLM: 8,
  DOGE: 8,
  UNI: 8,
  SOL: 8,
  AVAX: 8,
  MATIC: 8,
  ATOM: 8,
  ALGO: 8,
  VET: 8,
  FIL: 8,
  TRX: 8,
  ETC: 8,
  XMR: 8,
  AAVE: 8,
  MKR: 8,
  COMP: 8,
  SNX: 8,
  YFI: 8,
  SUSHI: 8,
  CRV: 8,
};

const normSubtype = (s?: string | null) =>
  s
    ?.trim()
    .replace(/[\s-]+/g, '_')
    .toUpperCase() || undefined;

const minorUnit = (ccy: string) => new Decimal(10).pow(-(MINOR_UNIT_DIGITS[ccy.toUpperCase()] ?? 2));

/** True when a foreign-currency BUY/SELL settles in `accountCurrency` using a finite positive `fxRate`. */
export function settlesInAccountCurrency(a: Pick<EngineActivity, 'type' | 'currency' | 'accountCurrency' | 'fxRate'>): boolean {
  if ((a.type !== 'BUY' && a.type !== 'SELL') || !a.accountCurrency || a.accountCurrency === a.currency || !a.fxRate) return false;
  try {
    const r = new Decimal(a.fxRate);
    return r.isFinite() && r.gt(0);
  } catch {
    return false;
  }
}

// Mirrors Wealthfolio's `sell_is_proven_negative`: `q` is already scaled by the contract multiplier.
function isProvenNegativeSell(q: Decimal, p: Decimal, costs: Decimal, absAmount: Decimal, ccy: string): boolean {
  const gross = q.times(p);
  if (gross.lte(0)) return false;
  const expected = gross.minus(costs);
  if (expected.gte(0)) return false;
  const tol = Decimal.max(absAmount.times('1e-8'), minorUnit(ccy));
  return expected.abs().minus(absAmount).abs().lte(tol);
}

/**
 * Daily price / FX / income attribution and contribution analysis.
 *
 * Per line and day t (start-of-day quantity q, local price P, FX to base X):
 *   price += q·(P(t) − P(t−1))·X(t)     fx += q·P(t−1)·(X(t) − X(t−1))
 * A trade on day t changes q from t+1. The gap between the trade's cash value and its
 * value at that day's close (execution price vs close, fees) also goes into the price
 * effect, so that price + fx + income reconciles exactly with values and flows.
 */
export function attribute(input: AttributionInput): AttributionResult {
  const { baseCurrency, start, end } = input;
  const days = daysBetween(start, end);
  const n = days.length;
  if (n === 0) throw new Error(`Invalid date range: start (${start}) is after end (${end})`);
  const warnings: string[] = [];
  const activities = input.activities.filter((a) => a.date <= end).sort(compareActivities);

  // Quantities are expressed in post-split units: a raw quantity on date d is multiplied by
  // every split ratio dated after d.
  const splits = extractSplits(activities, warnings);
  const splitFactor = (assetId: string, date: string) => splitFactorOf(splits, assetId, date);
  const multiplier = (assetId?: string | null) => assetMultiplier(input.multipliers, assetId);

  const lines = new Map<string, Line>();
  const getLine = (kind: Line['kind'], id: string, currency: string) => {
    const key = `${kind}:${id}`;
    if (!lines.has(key)) lines.set(key, { kind, id, currency, events: [], tradePrices: [] });
    return lines.get(key)!;
  };

  const ignored = new Map<string, number>();
  // In deterministic same-day order, so openings precede closings and option expiries.
  for (const a of activities) bookActivity(a);

  // Cash follows Wealthfolio's portfolio engine: `amount` is the final cash (fees/taxes included);
  // only when it is missing do we derive it from quantity × price ± charges.
  function bookActivity(a: EngineActivity) {
    const ccy = a.currency;
    const add = (l: Line, ev: Omit<Ev, 'date' | 'ccy'> & { ccy?: string }) => l.events.push({ date: a.date, ccy, ...ev });
    const cash = (c = ccy) => getLine('cash', c, c);
    const getAsset = () => {
      if (!a.assetId) return undefined;
      const quote = input.quotes[a.assetId];
      // Ignore empty quote entries so minor-unit quote currencies (e.g. GBp) don't distort trade-currency fallbacks.
      return getLine('asset', a.assetId, quote && quote.points.length > 0 ? quote.currency : ccy);
    };
    const q = num(a.quantity).abs().times(multiplier(a.assetId));
    const p = num(a.unitPrice).abs();
    const hasAmount = a.amount != null && a.amount !== '';
    const rawAmount = num(a.amount);
    const amount = rawAmount.abs();
    const costs = num(a.fee).plus(num(a.tax));
    const subtype = normSubtype(a.subtype);
    const finalCash = (fallback: Decimal) => (hasAmount ? amount : fallback);

    switch (a.type) {
      case 'BUY':
      case 'SELL': {
        const asset = getAsset();
        if (!asset) return void warnings.push(`${a.type} on ${a.date} has no asset; skipped`);
        const sign = a.type === 'BUY' ? 1 : -1;
        const f = splitFactor(asset.id, a.date);
        let value = finalCash(sign > 0 ? q.times(p).plus(costs) : q.times(p).minus(costs));
        if (a.type === 'SELL' && hasAmount && (rawAmount.lt(0) || isProvenNegativeSell(q, p, costs, amount, ccy))) {
          value = amount.neg();
        }
        let cashCcy = ccy;
        // A foreign-currency trade with a positive fxRate settles in the account currency.
        if (settlesInAccountCurrency(a)) {
          value = value.times(num(a.fxRate));
          cashCcy = a.accountCurrency!;
        }
        add(asset, { dq: q.times(f).times(sign), kind: 'flow', amount: value.times(sign), ccy: cashCcy });
        add(cash(cashCcy), { dq: value.times(-sign), kind: 'flow', amount: value.times(-sign), ccy: cashCcy });
        if (p.gt(0) && ccy === asset.currency) asset.tradePrices.push({ date: a.date, value: p.div(f).toString() });
        return;
      }
      case 'DIVIDEND':
      case 'INTEREST':
      case 'CREDIT':
      case 'FEE':
      case 'TAX': {
        if (a.type === 'CREDIT' && (a.isExternal ?? subtype === 'BONUS')) {
          add(cash(), { dq: amount, kind: 'flow', amount, external: true });
          return;
        }
        // Reinvested income (DRIP / DIVIDEND_IN_KIND / STAKING_REWARD): retained on the holding, cash-neutral.
        if (a.assetId && q.gt(0) && isReinvestedIncome(a.type, subtype)) {
          const asset = getAsset()!;
          const f = splitFactor(asset.id, a.date);
          const net = amount.gt(0) ? amount : p.gt(0) ? q.times(p).minus(costs) : undefined;
          add(asset, { dq: q.times(f), kind: 'income', amount: net, incomeCategory: 'gross' });
          if (ccy === asset.currency) {
            if (p.gt(0)) asset.tradePrices.push({ date: a.date, value: p.div(f).toString() });
            else if (net?.gt(0)) asset.tradePrices.push({ date: a.date, value: net.div(q.times(f)).toString() });
          }
          return;
        }
        if (a.type === 'DIVIDEND' && subtype === 'RETURN_OF_CAPITAL' && a.assetId) {
          const asset = getAsset()!;
          const net = finalCash(q.times(p).minus(costs));
          add(asset, { dq: ZERO, kind: 'flow', amount: net.neg() });
          add(cash(), { dq: net, kind: 'flow', amount: net });
          return;
        }
        const isCost =
          a.type === 'FEE' ||
          a.type === 'TAX' ||
          (a.type === 'INTEREST' && (a.accountType === 'CREDIT_CARD' || subtype === 'LIABILITY_INTEREST_ACCRUAL'));
        const isFeeTax = isCost || (a.type === 'CREDIT' && (subtype === 'FEE_REFUND' || subtype === 'TAX_REFUND'));
        const incomeCategory = isFeeTax ? 'feeTax' : 'gross';
        const net = isCost ? (amount.isZero() ? costs : amount).neg() : finalCash(q.times(p).minus(costs));
        if (a.assetId) {
          const asset = getAsset()!;
          // Paid out of the holding into cash: income for the holding, an internal flow for cash.
          add(asset, { dq: ZERO, kind: 'income', amount: net, incomeCategory });
          add(cash(), { dq: net, kind: 'flow', amount: net });
        } else {
          add(cash(), { dq: net, kind: 'income', amount: net, incomeCategory });
        }
        return;
      }
      case 'DEPOSIT':
      case 'WITHDRAWAL':
      case 'TRANSFER_IN':
      case 'TRANSFER_OUT':
      case 'CONVERSION_IN':
      case 'CONVERSION_OUT': {
        // Transfers and conversions stay marked `external: true`: matching same-day legs across tracked
        // accounts cancel to zero in `externalFlows`, while single-account views, excluded HOLDINGS
        // counterparties, FX/swap spreads, and multi-day settlements need `external: true` to reconcile
        // (`ActivityDetails` omits `sourceGroupId`).
        const sign = INBOUND.has(a.type) ? 1 : -1;
        if (a.assetId && !q.isZero()) {
          const asset = getAsset()!;
          add(asset, { dq: q.times(splitFactor(asset.id, a.date)).times(sign), kind: 'flow', external: true });
          const fee = num(a.fee).abs();
          if (fee.gt(0)) {
            add(asset, { dq: ZERO, kind: 'income', amount: fee.neg(), incomeCategory: 'feeTax' });
            add(cash(), { dq: fee.neg(), kind: 'flow', amount: fee.neg() });
          }
          return;
        }
        const value = amount.times(sign);
        add(cash(), { dq: value, kind: 'flow', amount: value, external: true });
        return;
      }
      case 'SPLIT':
        return;
      case 'ADJUSTMENT':
        if (subtype === 'RETURN_OF_CAPITAL' && a.assetId) {
          const asset = getAsset()!;
          const net = finalCash(q.times(p).minus(costs));
          add(asset, { dq: ZERO, kind: 'flow', amount: net.neg() });
          add(cash(), { dq: net, kind: 'flow', amount: net });
          return;
        }
        if (subtype === 'NOTIONAL_DISTRIBUTION') return;
        if (subtype === 'LIABILITY_INTEREST_ACCRUAL') {
          const net = (amount.isZero() ? costs : amount).neg();
          if (a.assetId) {
            const asset = getAsset()!;
            add(asset, { dq: ZERO, kind: 'income', amount: net, incomeCategory: 'feeTax' });
            add(cash(), { dq: net, kind: 'flow', amount: net });
          } else {
            add(cash(), { dq: net, kind: 'income', amount: net, incomeCategory: 'feeTax' });
          }
          return;
        }
        if (subtype === 'LIABILITY_PRINCIPAL_PAYMENT') {
          const value = rawAmount.lt(0) ? rawAmount : amount.neg();
          add(cash(), { dq: value, kind: 'flow', amount: value, external: true });
          return;
        }
        if (a.assetId && isOptionSettlement(a.type, subtype)) {
          const asset = getAsset()!;
          // Like Wealthfolio: the position (long or short) shrinks toward zero; expiry and
          // zero-cash exercise/assignment realize no proceeds, while cash-settled ones move cash.
          const held = sum(asset.events.map((e) => e.dq));
          const expired = Decimal.min(!q.isZero() ? q.times(splitFactor(asset.id, a.date)) : held.abs(), held.abs());
          const dq = held.isZero() ? ZERO : expired.times(-held.s);
          if (amount.gt(0) && (subtype === 'OPTION_EXERCISE' || subtype === 'OPTION_ASSIGNMENT')) {
            const cashSigned = rawAmount.lt(0) ? rawAmount : held.gt(0) ? amount : amount.neg();
            add(asset, { dq, kind: 'flow', amount: cashSigned.neg() });
            add(cash(), { dq: cashSigned, kind: 'flow', amount: cashSigned });
          } else {
            if (costs.gt(0)) warnings.push(`Ignored fee/tax on ${subtype} adjustment for ${asset.id} on ${a.date}`);
            add(asset, { dq, kind: 'flow', amount: ZERO });
          }
          return;
        }
      // falls through: other adjustments are not modelled
      default:
        ignored.set(a.type, (ignored.get(a.type) ?? 0) + 1);
    }
  }
  for (const [type, count] of ignored) warnings.push(`Ignored ${count} ${type} activit${count === 1 ? 'y' : 'ies'}`);

  const ones = Array<Decimal>(n).fill(new Decimal(1));
  const fxCache = new Map<string, { values: Decimal[]; gaps: Gap[] }>([[baseCurrency, { values: ones, gaps: [] }]]);
  const fx = (ccy: string) => {
    if (!fxCache.has(ccy)) {
      const r = fillDaily(input.fxToBase[ccy] ?? [], days);
      if (!r) throw new Error(`No ${ccy}/${baseCurrency} exchange rate available`);
      fxCache.set(ccy, r);
    }
    return fxCache.get(ccy)!;
  };

  // ponytail: Decimal maths per line per calendar day; fine for a few years × tens of holdings.
  const capital = Array<Decimal>(n).fill(ZERO); // end-of-day portfolio value
  const dailyPrice = Array<Decimal>(n).fill(ZERO);
  const dailyFx = Array<Decimal>(n).fill(ZERO);
  const dailyIncome = Array<Decimal>(n).fill(ZERO);
  const dailyExternalFlows = Array<Decimal>(n).fill(ZERO); // per-day external flows so skipped lines never drop them
  let externalFlows = ZERO;
  const raw: (Omit<LineResult, 'contributionPp' | 'pricePp' | 'fxPp' | 'incomePp' | 'averageWeightPct'> & { paidOut: Decimal })[] = [];

  for (const [key, l] of lines) {
    let q = ZERO;
    const byDay = new Map<number, Ev[]>();
    for (const ev of l.events) {
      if (ev.date <= start) q = q.plus(ev.dq);
      else {
        const i = diffDays(start, ev.date);
        byDay.set(i, [...(byDay.get(i) ?? []), ev]);
      }
    }
    if (q.isZero() && byDay.size === 0) continue;

    const X = fx(l.currency).values;
    let P = ones;
    let gaps: Gap[] = [];
    let startPrice: Decimal | null = null;
    let endPrice: Decimal | null = null;
    if (l.kind === 'asset') {
      const quoted = fillDaily(splitAdjusted(input.quotes[l.id]?.points ?? [], splits.get(l.id) ?? []), days);
      const filled = quoted ?? fillDaily(l.tradePrices, days);
      if (!quoted && filled) warnings.push(`No quotes for ${l.id}; valued at its trade prices`);
      if (!filled) warnings.push(`No prices for ${l.id}; valued at 0`);
      P = filled?.values ?? Array<Decimal>(n).fill(ZERO);
      gaps = filled?.gaps ?? [];
      startPrice = filled ? P[0] : null;
      endPrice = filled ? P[n - 1] : null;
    }

    const held = Array<boolean>(n).fill(false); // end-of-day quantity ≠ 0
    held[0] = !q.isZero();
    const startValue = q.times(P[0]).times(X[0]);
    capital[0] = capital[0].plus(startValue);
    let prevVal = startValue;
    let lineCapitalSum = ZERO;
    const lineDaily: DailyPoint[] = [{ date: days[0], priceEffect: ZERO, fxEffect: ZERO, income: ZERO, gain: ZERO, value: startValue }];
    let priceEffect = ZERO,
      fxEffect = ZERO,
      netFlows = ZERO,
      income = ZERO,
      grossIncome = ZERO,
      feesAndTaxes = ZERO,
      paidOut = ZERO;
    for (let i = 1; i < n; i++) {
      lineCapitalSum = lineCapitalSum.plus(prevVal);
      if (!q.isZero()) {
        priceEffect = priceEffect.plus(q.times(P[i].minus(P[i - 1])).times(X[i]));
        fxEffect = fxEffect.plus(q.times(P[i - 1]).times(X[i].minus(X[i - 1])));
      }
      for (const ev of byDay.get(i) ?? []) {
        const atClose = ev.dq.times(P[i]).times(X[i]);
        const v = ev.amount ? ev.amount.times(fx(ev.ccy).values[i]) : atClose;
        if (ev.kind === 'flow' || !ev.dq.isZero()) priceEffect = priceEffect.plus(atClose.minus(v));
        if (ev.kind === 'flow') netFlows = netFlows.plus(v);
        else {
          income = income.plus(v);
          if (ev.incomeCategory === 'feeTax') feesAndTaxes = feesAndTaxes.plus(v);
          else grossIncome = grossIncome.plus(v);
          if (ev.dq.isZero()) paidOut = paidOut.plus(v);
        }
        if (ev.external) {
          externalFlows = externalFlows.plus(v);
          dailyExternalFlows[i] = dailyExternalFlows[i].plus(v);
        }
        q = q.plus(ev.dq);
      }
      const val = q.isZero() ? ZERO : q.times(P[i]).times(X[i]);
      capital[i] = capital[i].plus(val);
      held[i] = !q.isZero();
      prevVal = val;
      lineDaily.push({
        date: days[i],
        priceEffect,
        fxEffect,
        income,
        gain: priceEffect.plus(fxEffect).plus(income),
        value: val,
      });
    }
    // A stale price only matters on days the holding is actually held.
    gaps = gaps.filter((g) => {
      const from = Math.max(0, diffDays(start, g.from));
      return held.slice(from, diffDays(start, g.to)).some(Boolean);
    });

    const endValue = q.times(P[n - 1]).times(X[n - 1]);
    const gain = priceEffect.plus(fxEffect).plus(income);
    const residual = gain.minus(endValue.minus(startValue).minus(netFlows).plus(paidOut));
    if ([startValue, endValue, netFlows, income, grossIncome, feesAndTaxes, gain].every((d) => d.isZero())) continue;
    for (let i = 1; i < n; i++) {
      dailyPrice[i] = dailyPrice[i].plus(lineDaily[i].priceEffect);
      dailyFx[i] = dailyFx[i].plus(lineDaily[i].fxEffect);
      dailyIncome[i] = dailyIncome[i].plus(lineDaily[i].income);
    }
    const lineAvgCap = n > 1 ? lineCapitalSum.div(n - 1) : ZERO;
    raw.push({
      key,
      kind: l.kind,
      id: l.id,
      currency: l.currency,
      gaps,
      startValue,
      endValue,
      netFlows,
      income,
      grossIncome,
      feesAndTaxes,
      priceEffect,
      fxEffect,
      gain,
      paidOut,
      residual,
      reconciled: residual.abs().lte(TOLERANCE),
      averageCapital: lineAvgCap,
      standaloneReturnPct: lineAvgCap.lte(0) ? null : gain.div(lineAvgCap).times(100),
      startPrice,
      endPrice,
      closed: l.kind === 'asset' && q.isZero(),
      daily: lineDaily,
    });
  }

  // Average capital = mean start-of-day value over days start+1..end.
  const averageCapital = n > 1 ? sum(capital.slice(0, n - 1)).div(n - 1) : ZERO;
  const pp = (x: Decimal) => (averageCapital.lte(0) ? null : x.div(averageCapital).times(100));
  const withPp = <T extends { gain: Decimal; priceEffect: Decimal; fxEffect: Decimal; income: Decimal }>(c: T) => ({
    ...c,
    contributionPp: pp(c.gain),
    pricePp: pp(c.priceEffect),
    fxPp: pp(c.fxEffect),
    incomePp: pp(c.income),
  });

  const lineResults: LineResult[] = raw.map(({ paidOut: _, ...l }) => ({
    ...withPp(l),
    averageWeightPct: averageCapital.lte(0) ? null : l.averageCapital.div(averageCapital).times(100),
  }));
  const totalOf = (
    k: keyof Pick<
      Components,
      'startValue' | 'endValue' | 'netFlows' | 'income' | 'grossIncome' | 'feesAndTaxes' | 'priceEffect' | 'fxEffect' | 'gain'
    >,
  ) => sum(lineResults.map((l) => l[k]));
  const t = {
    startValue: totalOf('startValue'),
    endValue: totalOf('endValue'),
    netFlows: totalOf('netFlows'),
    income: totalOf('income'),
    grossIncome: totalOf('grossIncome'),
    feesAndTaxes: totalOf('feesAndTaxes'),
    priceEffect: totalOf('priceEffect'),
    fxEffect: totalOf('fxEffect'),
    gain: totalOf('gain'),
  };
  // Independent total check: internal flows (trades, dividends into cash) must cancel out,
  // leaving only external flows.
  const totalResidual = t.gain.minus(t.endValue.minus(t.startValue).minus(externalFlows));

  let cumExt = ZERO;
  const daily: PortfolioDailyPoint[] = days.map((date, i) => {
    cumExt = cumExt.plus(dailyExternalFlows[i]);
    return {
      date,
      priceEffect: dailyPrice[i],
      fxEffect: dailyFx[i],
      income: dailyIncome[i],
      gain: dailyPrice[i].plus(dailyFx[i]).plus(dailyIncome[i]),
      value: capital[i],
      externalFlows: cumExt,
    };
  });

  const keptCurrencies = new Set(lineResults.map((l) => l.currency));
  const fxGaps: Record<string, Gap[]> = {};
  for (const [ccy, { gaps }] of fxCache) if (gaps.length && keptCurrencies.has(ccy)) fxGaps[ccy] = gaps;

  return {
    baseCurrency,
    start,
    end,
    lines: lineResults,
    total: { ...withPp(t), externalFlows, residual: totalResidual, reconciled: totalResidual.abs().lte(TOLERANCE) },
    averageCapital,
    daily,
    fxGaps,
    warnings,
  };
}

const relativeDistance = (v: Decimal, target: Decimal) => v.minus(target).abs().div(Decimal.max(target.abs(), 1));

/**
 * Put quotes on a split-adjusted basis. Like Wealthfolio, a split counts as already adjusted
 * by the provider when the close just before it is nearer the close just after it than
 * `ratio` times it; otherwise the earlier closes are divided by the ratio.
 */
function splitAdjusted(points: PricePoint[], splits: { date: string; ratio: Decimal }[]): PricePoint[] {
  if (splits.length === 0) return points;
  const sorted = [...points].sort((x, y) => x.date.localeCompare(y.date));
  const unadjusted = splits.filter(({ date, ratio }) => {
    if (ratio.eq(1)) return false;
    let before: PricePoint | undefined;
    let after: PricePoint | undefined;
    for (const p of sorted) {
      if (p.date < date) before = p;
      else {
        after = p;
        break;
      }
    }
    if (!before || !after || new Decimal(before.value).lte(0) || new Decimal(after.value).lte(0)) return false;
    const observed = new Decimal(before.value).div(after.value);
    return relativeDistance(observed, new Decimal(1)).gte(relativeDistance(observed, ratio));
  });
  if (unadjusted.length === 0) return points;
  return sorted.map((p) => {
    const factor = unadjusted.filter((sp) => p.date < sp.date).reduce((f, sp) => f.times(sp.ratio), new Decimal(1));
    return factor.eq(1) ? p : { ...p, value: new Decimal(p.value).div(factor).toString() };
  });
}
