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
import { useEffect, useMemo, useRef, useState, type ComponentProps, type JSX } from 'react';
import type { RiskRow } from '../../lib/attribution/risk';
import { clampZero, fmtPct, fmtUnsignedPct, niceAxis } from '../../lib/format';

const CHART_ROW_HEIGHT = 26;
const TOP_BOTTOM_COUNT = 6;
const COLLAPSE_THRESHOLD = 12;
const COMPACT_BREAKPOINT_PX = 520;
const Y_AXIS_WIDTH_DESKTOP = 190;
const Y_AXIS_WIDTH_COMPACT = 100;
const MAX_LABEL_DESKTOP = 20;
const MAX_LABEL_COMPACT = 12;

const shareChartConfig = {
  risk: { label: 'Risk share', color: 'var(--chart-1)' },
  weight: { label: 'Avg weight', color: 'var(--foreground)' },
} satisfies ChartConfig;

const volChartConfig = {
  risk: { label: 'Vol contribution', color: 'var(--chart-1)' },
} satisfies ChartConfig;

const LEGEND_ORDER = ['risk'];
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
  risk: number;
  weight?: number | null;
}

function sumOmitted(omitted: ChartRow[], includeWeight: boolean): ChartRow {
  const risk = omitted.reduce((acc, r) => acc + r.risk, 0);
  if (!includeWeight) {
    return { name: `Other (${omitted.length})`, risk };
  }
  const weights = omitted.map((r) => r.weight).filter((w): w is number => w != null && Number.isFinite(w));
  return {
    name: `Other (${omitted.length})`,
    risk,
    weight: weights.length > 0 ? weights.reduce((acc, w) => acc + w, 0) : null,
  };
}

export function RiskContributionChart({
  rows,
  unit,
  onUnitChange,
}: {
  rows: RiskRow[];
  unit?: 'share' | 'vol';
  onUnitChange?: (u: 'share' | 'vol') => void;
}): JSX.Element {
  const [localUnit, setLocalUnit] = useState<'share' | 'vol'>('share');
  const [showAll, setShowAll] = useState(false);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeUnit: 'share' | 'vol' = unit ?? localUnit;
  const chartConfig = activeUnit === 'share' ? shareChartConfig : volChartConfig;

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

  const selectUnit = (next: 'share' | 'vol') => {
    if (unit === undefined) setLocalUnit(next);
    onUnitChange?.(next);
  };

  const { chartData, activeCount } = useMemo(() => {
    const includeWeight = activeUnit === 'share';
    const active: ChartRow[] = [];
    for (const row of rows) {
      const metric = includeWeight ? row.riskSharePct : row.volContributionPp;
      if (metric == null || !Number.isFinite(metric) || clampZero(metric) === 0) continue;
      if (includeWeight) {
        active.push({
          name: row.label,
          risk: metric,
          weight: row.averageWeightPct != null && Number.isFinite(row.averageWeightPct) ? row.averageWeightPct : null,
        });
      } else {
        active.push({ name: row.label, risk: metric });
      }
    }

    const sorted = [...active].sort((a, b) => b.risk - a.risk || a.name.localeCompare(b.name));
    const total = sorted.length;
    if (showAll || total <= COLLAPSE_THRESHOLD) {
      return { chartData: sorted, activeCount: total };
    }

    const positives = sorted.filter((r) => r.risk > 0);
    const negatives = sorted.filter((r) => r.risk < 0);
    if (positives.length >= TOP_BOTTOM_COUNT && negatives.length >= TOP_BOTTOM_COUNT) {
      const top = positives.slice(0, TOP_BOTTOM_COUNT);
      const bottom = negatives.slice(-TOP_BOTTOM_COUNT);
      const kept = new Set<ChartRow>([...top, ...bottom]);
      const omitted = sorted.filter((r) => !kept.has(r));
      return {
        chartData: [...top, sumOmitted(omitted, includeWeight), ...bottom],
        activeCount: total,
      };
    }

    const byAbs = [...sorted].sort((a, b) => Math.abs(b.risk) - Math.abs(a.risk) || a.name.localeCompare(b.name));
    const kept = new Set<ChartRow>(byAbs.slice(0, COLLAPSE_THRESHOLD));
    const keptSorted = sorted.filter((r) => kept.has(r));
    const omitted = sorted.filter((r) => !kept.has(r));
    const otherRow = sumOmitted(omitted, includeWeight);
    const keptPos = keptSorted.filter((r) => r.risk >= 0);
    const keptNeg = keptSorted.filter((r) => r.risk < 0);
    return {
      chartData: [...keptPos, otherRow, ...keptNeg],
      activeCount: total,
    };
  }, [rows, activeUnit, showAll]);

  const extent = useMemo(
    () =>
      chartData.reduce(
        (acc, d) => {
          const values = activeUnit === 'share' && d.weight != null && Number.isFinite(d.weight) ? [d.risk, d.weight] : [d.risk];
          return {
            min: Math.min(acc.min, ...values),
            max: Math.max(acc.max, ...values),
          };
        },
        { min: 0, max: 0 },
      ),
    [chartData, activeUnit],
  );

  const { domain, ticks, decimals } = useMemo(() => niceAxis(extent.min, extent.max), [extent]);

  const half = 0.5 * 10 ** -decimals;
  const formatXTick = (v: number): string => {
    const clean = Math.abs(v) < half ? 0 : v;
    const formatted = clean.toFixed(decimals).replace('-', '−');
    return activeUnit === 'share' ? `${formatted}%` : `${formatted} pp`;
  };

  const formatTooltipRisk = (v: unknown): string => {
    const raw = Number(v);
    if (!Number.isFinite(raw)) return 'n/a';
    const clean = clampZero(raw);
    if (activeUnit === 'share') return fmtPct(clean);
    return `${clean.toFixed(2).replace('-', '−')} pp`;
  };

  return (
    <div ref={containerRef} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {activeCount > COLLAPSE_THRESHOLD && (
            <Button size="sm" variant="outline" onClick={() => setShowAll((prev) => !prev)}>
              {showAll ? 'Show top & bottom' : `Show all (${activeCount})`}
            </Button>
          )}
        </div>
        <div role="group" aria-label="Risk chart unit" className="inline-flex items-center gap-1">
          <Button
            size="sm"
            variant={activeUnit === 'share' ? 'secondary' : 'ghost'}
            aria-pressed={activeUnit === 'share'}
            onClick={() => selectUnit('share')}
          >
            % share
          </Button>
          <Button
            size="sm"
            variant={activeUnit === 'vol' ? 'secondary' : 'ghost'}
            aria-pressed={activeUnit === 'vol'}
            onClick={() => selectUnit('vol')}
          >
            Vol (pp)
          </Button>
        </div>
      </div>

      {chartData.length === 0 ? (
        <p className="text-muted-foreground text-sm">No risk contributions to display.</p>
      ) : (
        <ChartContainer config={chartConfig} className="w-full" style={{ height: Math.max(160, chartData.length * CHART_ROW_HEIGHT + 60) }}>
          <ComposedChart data={chartData} layout="vertical" stackOffset="sign" margin={{ left: 8, right: 16 }}>
            <CartesianGrid horizontal={false} strokeDasharray="3 3" />
            <XAxis type="number" domain={domain} ticks={ticks} tickFormatter={formatXTick} />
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
                    const rowPayload = item?.payload as { weight?: unknown } | undefined;
                    const weightVal =
                      activeUnit === 'share' && key === 'risk' && rowPayload?.weight != null ? Number(rowPayload.weight) : undefined;
                    return (
                      <>
                        <div className="flex w-full justify-between gap-4">
                          <span className="text-muted-foreground">{chartConfig[key as keyof typeof chartConfig]?.label ?? key}</span>
                          <span className="font-mono tabular-nums">{formatTooltipRisk(v)}</span>
                        </div>
                        {weightVal !== undefined && Number.isFinite(weightVal) && (
                          <div className="border-border/50 mt-1 flex w-full justify-between gap-4 border-t pt-1 font-medium">
                            <span>Avg weight</span>
                            <span className="font-mono tabular-nums">{fmtUnsignedPct(weightVal)}</span>
                          </div>
                        )}
                      </>
                    );
                  }}
                />
              }
            />
            <ChartLegend itemSorter={legendSorter} content={<FilteredLegendContent />} />
            <Bar dataKey="risk" stackId="r" fill="var(--color-risk)" isAnimationActive={false} />
            {activeUnit === 'share' && (
              <Scatter dataKey="weight" fill="var(--color-weight)" legendType="none" tooltipType="none" isAnimationActive={false} />
            )}
          </ComposedChart>
        </ChartContainer>
      )}
    </div>
  );
}
