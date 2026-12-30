import { Button } from '@wealthfolio/ui';
import {
  Bar,
  CartesianGrid,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  ComposedChart,
  ReferenceLine,
  Scatter,
  XAxis,
  YAxis,
  type ChartConfig,
} from '@wealthfolio/ui/chart';
import Decimal from 'decimal.js';
import { useEffect, useMemo, useRef, useState, type ComponentProps, type JSX } from 'react';
import type { RollupRow } from '../../lib/attribution/rollup';
import { clampZero, niceAxis } from '../../lib/format';

const ZERO = new Decimal(0);
const MASK = '••••';
const CHART_ROW_HEIGHT = 26;
const TOP_BOTTOM_COUNT = 6;
const COLLAPSE_THRESHOLD = 12;
const COMPACT_BREAKPOINT_PX = 520;
const Y_AXIS_WIDTH_DESKTOP = 190;
const Y_AXIS_WIDTH_COMPACT = 100;
const MAX_LABEL_DESKTOP = 20;
const MAX_LABEL_COMPACT = 12;

const chartConfig = {
  price: { label: 'Price', color: 'var(--chart-1)' },
  fx: { label: 'FX', color: 'var(--chart-2)' },
  income: { label: 'Income', color: 'var(--chart-3)' },
  net: { label: 'Net total', color: 'var(--foreground)' },
} satisfies ChartConfig;

const LEGEND_ORDER = ['price', 'fx', 'income'];
// Module-level so the Legend gets a stable prop (recharts re-dispatches its settings when it changes).
const legendSorter = (item: { dataKey?: unknown }) => {
  const idx = LEGEND_ORDER.indexOf(String(item.dataKey));
  return idx === -1 ? LEGEND_ORDER.length : idx;
};

type ChartLegendContentProps = ComponentProps<typeof ChartLegendContent>;
type LegendPayloadItem = NonNullable<ChartLegendContentProps['payload']>[number] & { type?: string };

/** Recharts forwards `legendType="none"` items into custom `content`; `@wealthfolio/ui` renders every item unless filtered. */
function FilteredLegendContent({ payload, ...props }: Omit<ChartLegendContentProps, 'payload'> & { payload?: LegendPayloadItem[] }) {
  return <ChartLegendContent {...props} payload={payload?.filter((item) => item.type !== 'none')} />;
}

type ChartTooltipContentProps = ComponentProps<typeof ChartTooltipContent>;

/** Recharts' Tooltip forwards `tooltipType="none"` Scatter entries (value + category name) into `content`; strip them here. */
function FilteredTooltipContent({ payload, ...props }: ChartTooltipContentProps) {
  return <ChartTooltipContent {...props} payload={payload?.filter((item) => item.type !== 'none')} />;
}

interface ChartRow {
  name: string;
  price: number;
  fx: number;
  income: number;
  net: number;
}

interface InternalRow extends ChartRow {
  priceDec: Decimal;
  fxDec: Decimal;
  incomeDec: Decimal;
  netDec: Decimal;
}

function sumOmitted(omitted: InternalRow[]): ChartRow {
  return {
    name: `Other (${omitted.length})`,
    price: omitted.reduce((acc, r) => acc.plus(r.priceDec), ZERO).toNumber(),
    fx: omitted.reduce((acc, r) => acc.plus(r.fxDec), ZERO).toNumber(),
    income: omitted.reduce((acc, r) => acc.plus(r.incomeDec), ZERO).toNumber(),
    net: omitted.reduce((acc, r) => acc.plus(r.netDec), ZERO).toNumber(),
  };
}

function toChartRow({ name, price, fx, income, net }: InternalRow): ChartRow {
  return { name, price, fx, income, net };
}

export function ContributionChart({
  rows,
  baseCurrency,
  averageCapital,
  unit,
  onUnitChange,
  maskMoney = false,
}: {
  rows: RollupRow[];
  baseCurrency: string;
  averageCapital: Decimal;
  unit?: 'pp' | 'ccy';
  onUnitChange?: (u: 'pp' | 'ccy') => void;
  maskMoney?: boolean;
}): JSX.Element {
  const canPp = averageCapital.gt(0);
  const [localUnit, setLocalUnit] = useState<'pp' | 'ccy'>('pp');
  const [showAll, setShowAll] = useState(false);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeUnit: 'pp' | 'ccy' = canPp ? (unit ?? localUnit) : 'ccy';
  const hideMoney = maskMoney && activeUnit === 'ccy';

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => setContainerWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isCompact = containerWidth > 0 && containerWidth < COMPACT_BREAKPOINT_PX;
  const yAxisWidth = isCompact ? Y_AXIS_WIDTH_COMPACT : Y_AXIS_WIDTH_DESKTOP;
  const maxLabelLen = isCompact ? MAX_LABEL_COMPACT : MAX_LABEL_DESKTOP;

  const selectUnit = (next: 'pp' | 'ccy') => {
    if (next === 'pp' && !canPp) return;
    if (unit === undefined) setLocalUnit(next);
    onUnitChange?.(next);
  };

  const { chartData, nonZeroCount } = useMemo(() => {
    const nonZero: InternalRow[] = [];
    for (const row of rows) {
      const priceDec = activeUnit === 'pp' ? (row.pricePp ?? ZERO) : row.priceEffect;
      const fxDec = activeUnit === 'pp' ? (row.fxPp ?? ZERO) : row.fxEffect;
      const incomeDec = activeUnit === 'pp' ? (row.incomePp ?? ZERO) : row.income;
      const netDec = activeUnit === 'pp' ? (row.contributionPp ?? ZERO) : row.gain;
      const price = priceDec.toNumber();
      const fx = fxDec.toNumber();
      const income = incomeDec.toNumber();
      if (clampZero(price) === 0 && clampZero(fx) === 0 && clampZero(income) === 0) continue;
      nonZero.push({
        name: row.label,
        price,
        fx,
        income,
        net: netDec.toNumber(),
        priceDec,
        fxDec,
        incomeDec,
        netDec,
      });
    }

    const sorted = [...nonZero].sort((a, b) => b.net - a.net);
    const total = sorted.length;
    if (showAll || total <= COLLAPSE_THRESHOLD) {
      return { chartData: sorted.map(toChartRow), nonZeroCount: total };
    }

    const positives = sorted.filter((r) => r.net > 0);
    const negatives = sorted.filter((r) => r.net < 0);
    if (positives.length >= TOP_BOTTOM_COUNT && negatives.length >= TOP_BOTTOM_COUNT) {
      const top = positives.slice(0, TOP_BOTTOM_COUNT);
      const bottom = negatives.slice(-TOP_BOTTOM_COUNT);
      const kept = new Set<InternalRow>([...top, ...bottom]);
      const omitted = sorted.filter((r) => !kept.has(r));
      return {
        chartData: [...top.map(toChartRow), sumOmitted(omitted), ...bottom.map(toChartRow)],
        nonZeroCount: total,
      };
    }

    const byAbs = [...sorted].sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
    const kept = new Set<InternalRow>(byAbs.slice(0, COLLAPSE_THRESHOLD));
    const keptSorted = sorted.filter((r) => kept.has(r));
    const omitted = sorted.filter((r) => !kept.has(r));
    const otherRow = sumOmitted(omitted);
    const keptPos = keptSorted.filter((r) => r.net >= 0).map(toChartRow);
    const keptNeg = keptSorted.filter((r) => r.net < 0).map(toChartRow);
    return {
      chartData: keptPos.length > 0 ? [...keptPos, otherRow, ...keptNeg] : [...keptNeg, otherRow],
      nonZeroCount: total,
    };
  }, [rows, activeUnit, showAll]);

  // Bars stack positives and negatives separately, so the axis must span the largest of each.
  const stackExtent = useMemo(
    () =>
      chartData.reduce(
        (acc, d) => {
          const parts = [d.price, d.fx, d.income];
          const neg = parts.filter((v) => v < 0).reduce((a, v) => a + v, 0);
          const pos = parts.filter((v) => v > 0).reduce((a, v) => a + v, 0);
          return {
            min: Math.min(acc.min, neg, d.net),
            max: Math.max(acc.max, pos, d.net),
          };
        },
        { min: 0, max: 0 },
      ),
    [chartData],
  );

  const { domain, ticks, decimals } = useMemo(() => niceAxis(stackExtent.min, stackExtent.max), [stackExtent]);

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
  const formatXTick = (v: number): string => {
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
    <div ref={containerRef} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {nonZeroCount > COLLAPSE_THRESHOLD && (
            <Button size="sm" variant="outline" onClick={() => setShowAll((prev) => !prev)}>
              {showAll ? 'Show top & bottom' : `Show all (${nonZeroCount})`}
            </Button>
          )}
          {!canPp && <span className="text-muted-foreground text-xs">% unavailable when average capital is zero or negative</span>}
        </div>
        <div role="group" aria-label="Chart unit" className="inline-flex items-center gap-1">
          <Button
            size="sm"
            variant={activeUnit === 'pp' ? 'secondary' : 'ghost'}
            disabled={!canPp}
            aria-pressed={activeUnit === 'pp'}
            title={!canPp ? 'Percentage points unavailable when average capital is zero or negative' : 'Show percentage points'}
            onClick={() => selectUnit('pp')}
          >
            %
          </Button>
          <Button
            size="sm"
            variant={activeUnit === 'ccy' ? 'secondary' : 'ghost'}
            aria-pressed={activeUnit === 'ccy'}
            title={`Show ${baseCurrency}`}
            onClick={() => selectUnit('ccy')}
          >
            {baseCurrency}
          </Button>
        </div>
      </div>

      <ChartContainer config={chartConfig} className="w-full" style={{ height: Math.max(160, chartData.length * CHART_ROW_HEIGHT + 60) }}>
        <ComposedChart data={chartData} layout="vertical" stackOffset="sign" margin={{ left: 8, right: 16 }}>
          <CartesianGrid horizontal={false} strokeDasharray="3 3" />
          <XAxis type="number" domain={domain} ticks={ticks} hide={hideMoney} tickFormatter={formatXTick} />
          <YAxis
            type="category"
            dataKey="name"
            width={yAxisWidth}
            interval={0}
            tickLine={false}
            axisLine={false}
            // A plain <text> instead of recharts' default tick, which wraps long labels onto two lines.
            tick={({ x, y, payload }: { x: number | string; y: number | string; payload: { value: string } }) => (
              <text x={x} y={y} dy={4} textAnchor="end" fontSize={12} className="fill-muted-foreground">
                <title>{payload.value}</title>
                {payload.value.length > maxLabelLen ? `${payload.value.slice(0, maxLabelLen - 1)}…` : payload.value}
              </text>
            )}
          />
          <ReferenceLine x={0} stroke="var(--border)" />
          <ChartTooltip
            content={
              <FilteredTooltipContent
                formatter={(v, name, item) => {
                  const key = String(name ?? '');
                  const rowPayload = item?.payload as { net?: unknown } | undefined;
                  const netVal = key === 'income' ? rowPayload?.net : undefined;
                  return (
                    <>
                      <div className="flex w-full justify-between gap-4">
                        <span className="text-muted-foreground">{chartConfig[key as keyof typeof chartConfig]?.label ?? key}</span>
                        <span className="font-mono tabular-nums">{formatTooltipValue(v)}</span>
                      </div>
                      {netVal !== undefined && (
                        <div className="border-border/50 mt-1 flex w-full justify-between gap-4 border-t pt-1 font-medium">
                          <span>Net total</span>
                          <span className="font-mono tabular-nums">{formatTooltipValue(netVal)}</span>
                        </div>
                      )}
                    </>
                  );
                }}
              />
            }
          />
          {/* Recharts sorts legend items alphabetically; keep the bar stack's reading order instead. */}
          <ChartLegend itemSorter={legendSorter} content={<FilteredLegendContent />} />
          <Bar dataKey="price" stackId="c" fill="var(--color-price)" isAnimationActive={false} />
          <Bar dataKey="fx" stackId="c" fill="var(--color-fx)" isAnimationActive={false} />
          <Bar dataKey="income" stackId="c" fill="var(--color-income)" isAnimationActive={false} />
          <Scatter dataKey="net" fill="var(--color-net)" legendType="none" tooltipType="none" isAnimationActive={false} />
        </ComposedChart>
      </ChartContainer>
    </div>
  );
}
