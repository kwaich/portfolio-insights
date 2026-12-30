import { Button } from '@wealthfolio/ui';
import {
  Area,
  CartesianGrid,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
  type ChartConfig,
} from '@wealthfolio/ui/chart';
import { format, isValid, parseISO } from 'date-fns';
import type Decimal from 'decimal.js';
import { useMemo, useState, type JSX } from 'react';
import type { DailyPoint } from '../../lib/attribution/types';
import { clampZero, niceAxis } from '../../lib/format';

const MASK = '••••';

const chartConfig = {
  price: { label: 'Price', color: 'var(--chart-1)' },
  fx: { label: 'FX', color: 'var(--chart-2)' },
  income: { label: 'Income', color: 'var(--chart-3)' },
  gain: { label: 'Net gain', color: 'var(--foreground)' },
} satisfies ChartConfig;

const LEGEND_ORDER = ['price', 'fx', 'income', 'gain'];
// Module-level so the Legend gets a stable prop (recharts re-dispatches its settings when it changes).
const legendSorter = (item: { dataKey?: unknown }) => LEGEND_ORDER.indexOf(String(item.dataKey));

function formatDateTick(value: string): string {
  const parsed = parseISO(value);
  return isValid(parsed) ? format(parsed, 'MMM d') : value;
}

export function CumulativeChart({
  daily,
  baseCurrency,
  averageCapital,
  unit,
  onUnitChange,
  height = 280,
  compact = false,
  maskMoney = false,
}: {
  daily: DailyPoint[];
  baseCurrency: string;
  averageCapital: Decimal;
  unit?: 'pp' | 'ccy';
  onUnitChange?: (u: 'pp' | 'ccy') => void;
  height?: number;
  compact?: boolean;
  maskMoney?: boolean;
}): JSX.Element {
  const canPp = averageCapital.gt(0);
  const [localUnit, setLocalUnit] = useState<'pp' | 'ccy'>('pp');
  const activeUnit: 'pp' | 'ccy' = canPp ? (unit ?? localUnit) : 'ccy';
  const hideMoney = maskMoney && activeUnit === 'ccy';

  const selectUnit = (next: 'pp' | 'ccy') => {
    if (next === 'pp' && !canPp) return;
    if (unit === undefined) setLocalUnit(next);
    onUnitChange?.(next);
  };

  const data = useMemo(() => {
    const toVal = (d: Decimal) => (activeUnit === 'pp' ? d.div(averageCapital).times(100).toNumber() : d.toNumber());
    return daily.map((p) => ({
      date: p.date,
      price: toVal(p.priceEffect),
      fx: toVal(p.fxEffect),
      income: toVal(p.income),
      gain: toVal(p.gain),
    }));
  }, [daily, activeUnit, averageCapital]);

  const { domain, ticks, decimals } = useMemo(() => {
    const extent = data.reduce(
      (acc, d) => {
        const parts = [d.price, d.fx, d.income];
        const neg = parts.filter((v) => v < 0).reduce((a, v) => a + v, 0);
        const pos = parts.filter((v) => v > 0).reduce((a, v) => a + v, 0);
        return {
          min: Math.min(acc.min, neg, d.gain),
          max: Math.max(acc.max, pos, d.gain),
        };
      },
      { min: 0, max: 0 },
    );
    return niceAxis(extent.min, extent.max);
  }, [data]);

  const axisMoneyFmt = useMemo(
    () =>
      new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: baseCurrency,
        minimumFractionDigits: decimals > 2 ? 2 : 0,
        maximumFractionDigits: Math.max(0, Math.min(decimals, 4)),
      }),
    [baseCurrency, decimals],
  );

  const tooltipMoneyFmt = useMemo(
    () =>
      new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: baseCurrency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    [baseCurrency],
  );

  const half = 0.5 * 10 ** -decimals;
  const formatYTick = (v: number): string => {
    if (hideMoney) return '';
    const clean = Math.abs(v) < half ? 0 : v;
    if (activeUnit === 'pp') {
      return `${clean.toFixed(decimals).replace('-', '−')}%`;
    }
    return axisMoneyFmt.format(clean);
  };

  const formatTooltipValue = (v: unknown): string => {
    if (hideMoney) return MASK;
    const raw = Number(v);
    const clean = Number.isFinite(raw) ? clampZero(raw) : 0;
    if (activeUnit === 'pp') {
      return `${clean.toFixed(2).replace('-', '−')}%`;
    }
    return tooltipMoneyFmt.format(clean);
  };

  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!canPp && !compact && (
          <span className="text-muted-foreground text-xs">% unavailable when average capital is zero or negative</span>
        )}
        <div role="group" aria-label="Chart unit" className="inline-flex items-center gap-1">
          <Button
            size={compact ? 'xs' : 'sm'}
            variant={activeUnit === 'pp' ? 'secondary' : 'ghost'}
            disabled={!canPp}
            aria-pressed={activeUnit === 'pp'}
            title={!canPp ? 'Percentage points unavailable when average capital is zero or negative' : 'Show percentage points'}
            onClick={() => selectUnit('pp')}
          >
            %
          </Button>
          <Button
            size={compact ? 'xs' : 'sm'}
            variant={activeUnit === 'ccy' ? 'secondary' : 'ghost'}
            aria-pressed={activeUnit === 'ccy'}
            title={`Show ${baseCurrency}`}
            onClick={() => selectUnit('ccy')}
          >
            {baseCurrency}
          </Button>
        </div>
      </div>

      <ChartContainer config={chartConfig} className="w-full" style={{ height }}>
        <ComposedChart data={data} stackOffset="sign" margin={{ left: 4, right: 12, top: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={compact ? 40 : 28} tickFormatter={formatDateTick} />
          <YAxis
            type="number"
            domain={domain}
            ticks={ticks}
            hide={hideMoney}
            width={compact ? 56 : 72}
            tickLine={false}
            axisLine={false}
            tickFormatter={formatYTick}
          />
          <ReferenceLine y={0} stroke="var(--border)" />
          <ChartTooltip
            content={
              <ChartTooltipContent
                formatter={(v, name) => (
                  <div className="flex w-full justify-between gap-4">
                    <span className="text-muted-foreground">{chartConfig[name as keyof typeof chartConfig]?.label ?? String(name)}</span>
                    <span className="font-mono tabular-nums">{formatTooltipValue(v)}</span>
                  </div>
                )}
              />
            }
          />
          <ChartLegend itemSorter={legendSorter} content={<ChartLegendContent />} />
          <Area
            type="monotone"
            dataKey="price"
            stackId="a"
            stroke="var(--color-price)"
            fill="var(--color-price)"
            fillOpacity={0.35}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="fx"
            stackId="a"
            stroke="var(--color-fx)"
            fill="var(--color-fx)"
            fillOpacity={0.35}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="income"
            stackId="a"
            stroke="var(--color-income)"
            fill="var(--color-income)"
            fillOpacity={0.35}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="gain"
            stroke="var(--color-gain)"
            strokeWidth={2}
            dot={data.length <= 1}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ChartContainer>
    </div>
  );
}
