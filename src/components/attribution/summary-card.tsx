import { Card, CardContent, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@wealthfolio/ui';
import type Decimal from 'decimal.js';
import type { JSX } from 'react';
import { diffDays } from '../../lib/attribution/series';
import type { Components } from '../../lib/attribution/types';
import { displayNum, fmtPct, fmtUnsignedPct, ppToneClass, toneClass } from '../../lib/format';
import type { PerformanceMetricsSummary } from '../../lib/load';

const MASK = '••••';

export function SummaryCard({
  total,
  averageCapital,
  hasForeignExposure,
  performance,
  signed,
  start,
  end,
  maskMoney = false,
}: {
  total: Components;
  averageCapital: Decimal;
  hasForeignExposure: boolean;
  performance: PerformanceMetricsSummary | null;
  signed: Intl.NumberFormat;
  start: string;
  end: string;
  maskMoney?: boolean;
}): JSX.Element {
  const fmtMoney = (d: Decimal) => (maskMoney ? MASK : signed.format(displayNum(d)));
  const moneyTone = (d: Decimal) => (maskMoney ? '' : toneClass(d, true));
  const isMultiYear = diffDays(start, end) > 365;
  const hasIncomeTooltip = !total.feesAndTaxes.isZero();
  const hasRisk = performance != null && (performance.volatility != null || performance.maxDrawdown != null);

  let headline: string;
  if (averageCapital.lt(0)) {
    headline =
      'Average portfolio value was negative during this period (for example, due to missing cash deposits), so contributions cannot be computed.';
  } else if (averageCapital.isZero()) {
    headline = 'No capital was invested during this period, so contributions cannot be computed.';
  } else if (!hasForeignExposure) {
    headline = `Total return was ${fmtPct(total.contributionPp?.toNumber())} this period.`;
  } else {
    headline = `Currency moves contributed ${fmtPct(total.fxPp?.toNumber())} this period.`;
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-6">
        <p className="text-lg">{headline}</p>
        <TooltipProvider>
          <ul aria-label="Return breakdown" className="flex flex-wrap gap-x-8 gap-y-2">
            {[
              { label: 'Price', amount: total.priceEffect, pp: total.pricePp },
              { label: 'FX', amount: total.fxEffect, pp: total.fxPp },
              { label: 'Income', amount: total.income, pp: total.incomePp },
            ].map((part) => {
              const showTooltip = part.label === 'Income' && hasIncomeTooltip;
              const inner = (
                <>
                  <span
                    className={
                      showTooltip ? 'text-muted-foreground underline decoration-dotted underline-offset-4' : 'text-muted-foreground'
                    }
                  >
                    {part.label}
                  </span>
                  <span className={`font-medium tabular-nums ${moneyTone(part.amount)}`}>{fmtMoney(part.amount)}</span>
                  <span className={`text-xs tabular-nums ${ppToneClass(part.pp)}`}>{fmtPct(part.pp?.toNumber(), '–')}</span>
                </>
              );
              return (
                <li key={part.label} className="flex items-baseline gap-2 text-sm">
                  {showTooltip ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button type="button" className="inline-flex cursor-help items-baseline gap-2 text-left">
                          {inner}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs space-y-1">
                        <div className="flex justify-between gap-4">
                          <span>Gross income</span>
                          <span className="font-medium tabular-nums">{fmtMoney(total.grossIncome)}</span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span>Fees &amp; taxes</span>
                          <span className="font-medium tabular-nums">{fmtMoney(total.feesAndTaxes)}</span>
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    inner
                  )}
                </li>
              );
            })}
          </ul>
          <div className="text-muted-foreground flex flex-wrap gap-x-8 gap-y-2 text-sm">
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Close of {start} → {end}
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                {start} is the closing valuation snapshot before the first counted day of the period.
              </TooltipContent>
            </Tooltip>
            <span>
              Total gain <span className={`font-medium tabular-nums ${moneyTone(total.gain)}`}>{fmtMoney(total.gain)}</span>
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Simple return on average capital{' '}
                  <span className="text-foreground font-medium tabular-nums">{fmtPct(total.contributionPp?.toNumber())}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                Total gain ÷ average daily portfolio value. Money added mid-period only counts for the days it was invested, so this is what
                your money actually earned. Holdings&apos; contributions add up to it.
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Wealthfolio TWR{' '}
                  <span className="text-foreground font-medium tabular-nums">
                    {fmtPct(performance?.twr == null ? null : performance.twr * 100)}
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs space-y-1">
                <p>
                  Time-weighted return: daily returns compounded, so the timing and size of deposits and withdrawals have no effect. It
                  differs from simple return when money moved in or out during the period.
                </p>
                {performance?.twr == null && performance?.twrUnavailableReason && (
                  <p className="text-muted-foreground">{performance.twrUnavailableReason}</p>
                )}
              </TooltipContent>
            </Tooltip>
            {performance?.twr == null && performance?.returnOnCost != null && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                    ROI <span className="text-foreground font-medium tabular-nums">{fmtPct(performance.returnOnCost * 100)}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  Return on cost: gain divided by capital put in. Wealthfolio reports this instead of TWR when holdings-mode accounts are
                  included.
                </TooltipContent>
              </Tooltip>
            )}
            {isMultiYear && performance?.twr != null && performance.annualizedTwr != null && (
              <span>
                Annualized TWR <span className="text-foreground font-medium tabular-nums">{fmtPct(performance.annualizedTwr * 100)}</span>
              </span>
            )}
            {performance?.irr != null && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                    IRR <span className="text-foreground font-medium tabular-nums">{fmtPct(performance.irr * 100)}</span>
                    {isMultiYear && performance.annualizedIrr != null && (
                      <span>
                        {' '}
                        (annualized{' '}
                        <span className="text-foreground font-medium tabular-nums">{fmtPct(performance.annualizedIrr * 100)}</span>)
                      </span>
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  Money-weighted internal rate of return: accounts for the timing and size of deposits and withdrawals over the period.
                </TooltipContent>
              </Tooltip>
            )}
            {hasRisk && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                    Risk
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs space-y-1">
                  {performance.volatility != null && (
                    <div className="flex justify-between gap-4">
                      <span>Volatility</span>
                      <span className="font-medium tabular-nums">{fmtUnsignedPct(performance.volatility * 100)}</span>
                    </div>
                  )}
                  {performance.maxDrawdown != null && (
                    <div className="flex justify-between gap-4">
                      <span>Max drawdown</span>
                      <span className="font-medium tabular-nums">
                        {fmtPct(performance.maxDrawdown * 100)}
                        {performance.peakDate && performance.troughDate ? ` (${performance.peakDate} → ${performance.troughDate})` : ''}
                      </span>
                    </div>
                  )}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </TooltipProvider>
      </CardContent>
    </Card>
  );
}
