import {
  Area,
  CartesianGrid,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ComposedChart,
  ReferenceLine,
  XAxis,
  YAxis,
  type ChartConfig,
} from '@wealthfolio/ui/chart';
import { format, isValid, parseISO } from 'date-fns';
import { useMemo, type JSX } from 'react';
import type { DrawdownPoint } from '../../lib/attribution/risk';
import { clampZero, fmtPct, niceAxis } from '../../lib/format';

const chartConfig = {
  drawdown: { label: 'Drawdown', color: 'var(--destructive)' },
} satisfies ChartConfig;

function formatDateTick(value: string): string {
  const parsed = parseISO(value);
  return isValid(parsed) ? format(parsed, 'MMM d') : value;
}

export function DrawdownChart({
  series,
  maxDrawdownTroughDate,
  height = 240,
}: {
  series: DrawdownPoint[];
  maxDrawdownTroughDate?: string | null;
  height?: number;
}): JSX.Element {
  const { domain, ticks, decimals } = useMemo(() => {
    const min = series.reduce((acc, p) => (Number.isFinite(p.drawdownPct) ? Math.min(acc, p.drawdownPct) : acc), -0.5);
    return niceAxis(min, 0);
  }, [series]);

  if (series.length < 2) {
    return <p className="text-muted-foreground text-sm">Not enough active days to plot drawdown.</p>;
  }

  const half = 0.5 * 10 ** -decimals;
  const formatYTick = (v: number): string => {
    const clean = Math.abs(v) < half ? 0 : v;
    return `${clean.toFixed(decimals).replace('-', '−')}%`;
  };

  return (
    <ChartContainer config={chartConfig} className="w-full" style={{ height }}>
      <ComposedChart data={series} margin={{ left: 4, right: 12, top: 4, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={28} tickFormatter={formatDateTick} />
        <YAxis type="number" domain={domain} ticks={ticks} width={72} tickLine={false} axisLine={false} tickFormatter={formatYTick} />
        <ReferenceLine y={0} stroke="var(--border)" />
        <ChartTooltip
          content={
            <ChartTooltipContent
              formatter={(v, name, item) => {
                const raw = Number(v);
                const payload = item?.payload as Partial<DrawdownPoint> | undefined;
                const peakDate = typeof payload?.peakDate === 'string' && payload.peakDate ? payload.peakDate : null;
                const isTrough = Boolean(maxDrawdownTroughDate && payload?.date === maxDrawdownTroughDate);
                const label = name === 'drawdownPct' ? chartConfig.drawdown.label : String(name);
                const formatted = Number.isFinite(raw) ? fmtPct(clampZero(raw)) : 'n/a';
                return (
                  <div className="w-full space-y-0.5">
                    <div className="flex w-full justify-between gap-4">
                      <span className="text-muted-foreground">{label}</span>
                      <span className="font-mono tabular-nums">{formatted}</span>
                    </div>
                    {name === 'drawdownPct' && peakDate && (
                      <div className="text-muted-foreground text-xs">
                        Peak: {peakDate}
                        {isTrough ? ' (max drawdown trough)' : ''}
                      </div>
                    )}
                  </div>
                );
              }}
            />
          }
        />
        <Area
          type="monotone"
          dataKey="drawdownPct"
          stroke="var(--color-drawdown)"
          fill="var(--color-drawdown)"
          fillOpacity={0.25}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ChartContainer>
  );
}
