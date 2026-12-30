import { Card, CardContent, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@wealthfolio/ui';
import type { JSX } from 'react';
import { MIN_VAR_DAYS, type RiskReport, type RiskRow } from '../../lib/attribution/risk';
import { clampZero, fmtPct, fmtUnsignedPct } from '../../lib/format';

export function RiskSummaryCard({ report, start, end }: { report: RiskReport; start: string; end: string }): JSX.Element {
  let headline: string;
  if (report.annualizedVolatilityPct === 0) {
    headline = 'Portfolio had zero measured volatility during this period.';
  } else if (report.annualizedVolatilityPct != null && report.annualizedVolatilityPct > 0) {
    const top = report.rows.reduce<RiskRow | null>((best, row) => {
      if (row.riskSharePct == null || !Number.isFinite(row.riskSharePct) || row.riskSharePct <= 0) return best;
      if (best == null || row.riskSharePct > (best.riskSharePct ?? 0)) return row;
      return best;
    }, null);
    headline =
      top != null && top.riskSharePct != null
        ? `${top.label} drove ${fmtUnsignedPct(top.riskSharePct)} of portfolio volatility this period.`
        : `Annualized volatility was ${fmtUnsignedPct(report.annualizedVolatilityPct)} this period.`;
  } else {
    headline = 'Not enough active days to measure portfolio volatility during this period.';
  }

  const drawdownSpan =
    clampZero(report.maxDrawdownPct) < 0 && report.maxDrawdownPeakDate && report.maxDrawdownTroughDate
      ? `${report.maxDrawdownPeakDate} → ${report.maxDrawdownTroughDate} → ${report.maxDrawdownRecoveryDate ?? 'not yet recovered'}`
      : null;
  const diversificationLabel =
    report.diversificationRatio != null && Number.isFinite(report.diversificationRatio)
      ? `${report.diversificationRatio.toFixed(2)}×`
      : 'n/a';
  const varLabel = report.var95Pct == null && report.cvar95Pct == null ? 'n/a' : `${fmtPct(report.var95Pct)} / ${fmtPct(report.cvar95Pct)}`;

  return (
    <Card>
      <CardContent className="space-y-3 p-6">
        <p className="text-lg">{headline}</p>
        <TooltipProvider>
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

            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Annualized vol{' '}
                  <span className="text-foreground font-medium tabular-nums">{fmtUnsignedPct(report.annualizedVolatilityPct)}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                Sample standard deviation of daily portfolio returns annualized using √365 calendar days.
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Max drawdown <span className="text-foreground font-medium tabular-nums">{fmtPct(report.maxDrawdownPct)}</span>
                  {drawdownSpan && ` (${drawdownSpan})`}
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs space-y-1">
                {drawdownSpan ? (
                  <>
                    <p>{drawdownSpan}</p>
                    <p className="text-muted-foreground">
                      Duration: <span className="text-foreground font-medium tabular-nums">{report.maxDrawdownDurationDays}d</span>
                    </p>
                    {report.longestUnderwaterDays > 0 && (
                      <p className="text-muted-foreground">
                        Longest underwater:{' '}
                        <span className="text-foreground font-medium tabular-nums">{report.longestUnderwaterDays}d</span>
                      </p>
                    )}
                  </>
                ) : (
                  <p>Portfolio did not fall below a prior peak during this period.</p>
                )}
              </TooltipContent>
            </Tooltip>

            <span>
              Current drawdown <span className="text-foreground font-medium tabular-nums">{fmtPct(report.currentDrawdownPct)}</span>
              {clampZero(report.currentDrawdownPct) < 0 && report.currentDrawdownDays > 0 && ` (${report.currentDrawdownDays}d since peak)`}
            </span>

            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Diversification ratio <span className="text-foreground font-medium tabular-nums">{diversificationLabel}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs space-y-1">
                <p>Sum of weight-scaled standalone group volatilities divided by total portfolio volatility.</p>
                {report.sumStandaloneVolPct != null && report.annualizedVolatilityPct != null && (
                  <div className="flex justify-between gap-4">
                    <span>Weighted standalone sum</span>
                    <span className="font-medium tabular-nums">{fmtUnsignedPct(report.sumStandaloneVolPct)}</span>
                  </div>
                )}
                {report.annualizedVolatilityPct != null && report.sumStandaloneVolPct != null && (
                  <div className="flex justify-between gap-4">
                    <span>Portfolio vol</span>
                    <span className="font-medium tabular-nums">{fmtUnsignedPct(report.annualizedVolatilityPct)}</span>
                  </div>
                )}
                {report.diversificationBenefitPct != null && (
                  <div className="flex justify-between gap-4">
                    <span>Diversification benefit</span>
                    <span className="font-medium tabular-nums">{fmtUnsignedPct(report.diversificationBenefitPct)}</span>
                  </div>
                )}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  95% daily VaR / CVaR <span className="text-foreground font-medium tabular-nums">{varLabel}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                {report.var95Pct == null || report.cvar95Pct == null
                  ? `Historical 95% daily Value at Risk requires at least ${MIN_VAR_DAYS} active days (${report.obsCount} available).`
                  : 'Historical 5th-percentile daily return (VaR) and average return across the worst 5% of active days (CVaR / Expected Shortfall).'}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="cursor-help text-left underline decoration-dotted underline-offset-4">
                  Active days <span className="text-foreground font-medium tabular-nums">{report.obsCount}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs space-y-1">
                <p>Daily return observations used to compute risk metrics.</p>
                {report.skippedDays > 0 && (
                  <p className="text-muted-foreground">
                    {report.skippedDays} skipped {report.skippedDays === 1 ? 'day' : 'days'} (prior-day portfolio value ≤ 0).
                  </p>
                )}
              </TooltipContent>
            </Tooltip>
          </div>
        </TooltipProvider>
      </CardContent>
    </Card>
  );
}
