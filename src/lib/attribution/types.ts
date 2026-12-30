import type Decimal from 'decimal.js';

/** Dates are calendar days, YYYY-MM-DD. Money/quantity fields are decimal strings. */
export interface EngineActivity {
  date: string;
  /** BUY, SELL, SPLIT, DIVIDEND, INTEREST, DEPOSIT, WITHDRAWAL, TRANSFER_IN, TRANSFER_OUT, CONVERSION_IN, CONVERSION_OUT, FEE, TAX, CREDIT, ADJUSTMENT */
  type: string;
  /** Subtypes handled by the engine: OPTION_EXPIRY/OPTION_EXPIRE, OPTION_EXERCISE/OPTION_ASSIGNMENT (zero-cash or cash-settled), DRIP, DIVIDEND_IN_KIND, STAKING_REWARD, RETURN_OF_CAPITAL (DIVIDEND or ADJUSTMENT), NOTIONAL_DISTRIBUTION, LIABILITY_INTEREST_ACCRUAL, LIABILITY_PRINCIPAL_PAYMENT, BONUS. */
  subtype?: string | null;
  /** Omit for pure cash activities. */
  assetId?: string | null;
  quantity?: string | null;
  unitPrice?: string | null;
  /** Final cash moved, fees and taxes already included (Wealthfolio semantics); for SPLIT the split ratio (2 = 2-for-1). */
  amount?: string | null;
  fee?: string | null;
  tax?: string | null;
  /** Currency of amount and unitPrice. */
  currency: string;
  /** Source account id, used for Account and Account group rollups. */
  accountId?: string;
  /** With fxRate, a BUY/SELL in a foreign currency settles in this currency at amount × fxRate. */
  accountCurrency?: string;
  /** Account kind (e.g. CREDIT_CARD so liability interest is booked as a charge). */
  accountType?: string;
  /** Explicit external-flow flag (from metadata.flow.is_external); overrides CREDIT subtype default. */
  isExternal?: boolean;
  fxRate?: string | null;
  /** Optional tie-breakers for deterministic same-day activity ordering. */
  timestamp?: string;
  createdAt?: string;
  id?: string;
}

export interface PricePoint {
  date: string;
  value: number | string;
}

export interface AttributionInput {
  baseCurrency: string;
  /** Valuation date of the starting snapshot (end of day). Effects are summed over start+1..end. */
  start: string;
  end: string;
  /** All activities up to `end`, including those before `start` (they build opening positions). */
  activities: EngineActivity[];
  /** Split-adjusted daily closes per asset, in the asset's quote currency. */
  quotes: Record<string, { currency: string; points: PricePoint[] }>;
  /** Units per contract per asset (options: usually 100); missing means 1. Quotes and unit prices are per unit. */
  multipliers?: Record<string, string>;
  /** Units of base currency per 1 unit of the keyed currency. The base currency itself is implied as 1. */
  fxToBase: Record<string, PricePoint[]>;
}

export interface Gap {
  from: string;
  to: string;
  days: number;
}

export interface Components {
  startValue: Decimal;
  endValue: Decimal;
  /** Buys − sells and transfers (asset lines); every non-income balance change (cash lines). */
  netFlows: Decimal;
  income: Decimal;
  grossIncome: Decimal;
  feesAndTaxes: Decimal;
  priceEffect: Decimal;
  fxEffect: Decimal;
  gain: Decimal;
  /** Percentage points of average capital; null when average capital is zero or negative. */
  contributionPp: Decimal | null;
  pricePp: Decimal | null;
  fxPp: Decimal | null;
  incomePp: Decimal | null;
  /** gain − (end − start − netFlows + income paid out of the line). Should be ~0. */
  residual: Decimal;
  reconciled: boolean;
}

export interface DailyPoint {
  date: string;
  priceEffect: Decimal;
  fxEffect: Decimal;
  income: Decimal;
  gain: Decimal;
  value: Decimal;
}

export interface PortfolioDailyPoint extends DailyPoint {
  externalFlows: Decimal;
}

export interface LineResult extends Components {
  key: string;
  kind: 'asset' | 'cash';
  /** Asset id for asset lines; currency code for cash lines. */
  id: string;
  currency: string;
  gaps: Gap[];
  /** Mean start-of-day value of the line over days start+1..end. */
  averageCapital: Decimal;
  /** Share of portfolio average capital, in percent; null when portfolio average capital is zero or negative. */
  averageWeightPct: Decimal | null;
  /** Gain as a percentage of the line's own average capital; null when line average capital is zero or negative. */
  standaloneReturnPct: Decimal | null;
  /** Local-currency price on `start`; null for cash or unpriced assets. */
  startPrice: Decimal | null;
  /** Local-currency price on `end`; null for cash or unpriced assets. */
  endPrice: Decimal | null;
  /** True for asset lines with zero ending quantity. */
  closed: boolean;
  /** Cumulative daily attribution series covering `start..end`. */
  daily: DailyPoint[];
}

export interface AttributionResult {
  baseCurrency: string;
  start: string;
  end: string;
  lines: LineResult[];
  /** Totals; `residual` here is checked against external flows (deposits, withdrawals, transfers). */
  total: Components & { externalFlows: Decimal };
  /** Mean start-of-day portfolio value over the period. */
  averageCapital: Decimal;
  /** Cumulative daily portfolio attribution series covering `start..end`. */
  daily: PortfolioDailyPoint[];
  fxGaps: Record<string, Gap[]>;
  warnings: string[];
}
