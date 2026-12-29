import { createContext, useContext, type CSSProperties, type ReactElement, type ReactNode } from 'react';

export type ChartConfig = Record<string, { label?: string; color?: string }>;

const ChartDataContext = createContext<Array<Record<string, unknown>>>([]);

export function ChartContainer({
  children,
  style,
  className,
}: {
  config: ChartConfig;
  children?: ReactNode;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <div data-testid="contribution-chart" className={className} style={style}>
      {children}
    </div>
  );
}

export function BarChart({
  data,
  children,
}: {
  data: Array<Record<string, unknown>>;
  layout?: string;
  stackOffset?: string;
  margin?: Record<string, number>;
  children?: ReactNode;
}) {
  return (
    <ChartDataContext.Provider value={data}>
      <div data-testid="bar-chart" data-chart-data={JSON.stringify(data)}>
        {children}
      </div>
    </ChartDataContext.Provider>
  );
}

export function ComposedChart({
  data,
  children,
}: {
  data: Array<Record<string, unknown>>;
  layout?: string;
  stackOffset?: string;
  margin?: Record<string, number>;
  children?: ReactNode;
}) {
  return (
    <ChartDataContext.Provider value={data}>
      <div data-testid="composed-chart" data-chart-data={JSON.stringify(data)}>
        {children}
      </div>
    </ChartDataContext.Provider>
  );
}

export function XAxis({
  tickFormatter,
  domain,
  ticks,
}: {
  type?: string;
  dataKey?: string;
  domain?: [number, number];
  ticks?: number[];
  tickFormatter?: (v: number) => string;
}) {
  return tickFormatter ? (
    <span data-testid="x-axis-sample" data-domain={JSON.stringify(domain ?? null)} data-ticks={JSON.stringify(ticks ?? null)}>
      {tickFormatter(1.5)} {tickFormatter(-0.01)}
    </span>
  ) : null;
}

export function YAxis({
  dataKey,
  tick,
}: {
  type?: string;
  dataKey?: string;
  width?: number;
  tickLine?: boolean;
  axisLine?: boolean;
  tickFormatter?: (v: number) => string;
  tick?: (props: { x: number | string; y: number | string; payload: { value: string } }) => ReactElement;
}) {
  const data = useContext(ChartDataContext);
  if (!tick || !dataKey) return null;
  return (
    <svg data-testid="y-axis-ticks">
      {data.map((row, idx) => (
        <g key={idx}>{tick({ x: 0, y: idx * 20, payload: { value: String(row[dataKey] ?? '') } })}</g>
      ))}
    </svg>
  );
}

export function ChartTooltip({ content }: { content?: ReactNode }) {
  return <div data-testid="chart-tooltip">{content}</div>;
}

export function ChartTooltipContent({ formatter }: { formatter?: (value: unknown, name: string) => ReactNode }) {
  if (!formatter) return null;
  return (
    <div data-testid="chart-tooltip-content">
      {formatter(1.234, 'price')}
      {formatter(-0.001, 'fx')}
      {formatter(0.5, 'customKey')}
    </div>
  );
}

type LegendItem = { dataKey: string; value: string };

/** Emulates recharts' Legend ordering: alphabetical by default, `itemSorter` overrides, `null` keeps bar order. */
export function ChartLegend({
  content,
  itemSorter,
}: {
  content?: ReactNode;
  itemSorter?: 'value' | 'dataKey' | ((item: LegendItem) => number | string) | null;
}) {
  const items: LegendItem[] = ['price', 'fx', 'income'].map((k) => ({ dataKey: k, value: k }));
  let ordered = [...items].sort((a, b) => a.value.localeCompare(b.value));
  if (itemSorter === null) ordered = items;
  else if (typeof itemSorter === 'function') {
    const sorter = itemSorter;
    ordered = [...items].sort((a, b) => (sorter(a) < sorter(b) ? -1 : sorter(a) > sorter(b) ? 1 : 0));
  }
  return (
    <div data-testid="chart-legend" data-legend-order={ordered.map((i) => i.dataKey).join(',')}>
      {content}
    </div>
  );
}

export function ChartLegendContent() {
  return null;
}

export function CartesianGrid(_props: { horizontal?: boolean; vertical?: boolean; strokeDasharray?: string }) {
  return null;
}

export function ReferenceLine(_props: { x?: number; y?: number; stroke?: string }) {
  return null;
}

export function Bar(_props: { dataKey?: string; stackId?: string; fill?: string }) {
  return null;
}

export function Area({ dataKey }: { dataKey?: string; [key: string]: unknown }) {
  return <span data-testid="chart-area" data-key={dataKey} />;
}

export function Line({ dataKey }: { dataKey?: string; [key: string]: unknown }) {
  return <span data-testid="chart-line" data-key={dataKey} />;
}
