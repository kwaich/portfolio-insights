import { Children, createContext, isValidElement, useContext, type CSSProperties, type ReactElement, type ReactNode } from 'react';

export type ChartConfig = Record<string, { label?: string; color?: string }>;

const ChartDataContext = createContext<Array<Record<string, unknown>>>([]);
const ChartSeriesContext = createContext<string[]>(['price', 'fx', 'income']);

function collectSeriesKeys(children: ReactNode): string[] {
  const keys: string[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ dataKey?: unknown; legendType?: unknown }>(child)) return;
    if (
      (child.type === Bar || child.type === Area || child.type === Line || child.type === Scatter) &&
      child.props.legendType !== 'none' &&
      typeof child.props.dataKey === 'string'
    ) {
      keys.push(child.props.dataKey);
    }
  });
  return keys.length > 0 ? keys : ['price', 'fx', 'income'];
}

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
  const keys = collectSeriesKeys(children);
  return (
    <ChartDataContext.Provider value={data}>
      <ChartSeriesContext.Provider value={keys}>
        <div data-testid="bar-chart" data-chart-data={JSON.stringify(data)}>
          {children}
        </div>
      </ChartSeriesContext.Provider>
    </ChartDataContext.Provider>
  );
}

export function ComposedChart({
  data,
  layout,
  children,
}: {
  data: Array<Record<string, unknown>>;
  layout?: string;
  stackOffset?: string;
  margin?: Record<string, number>;
  children?: ReactNode;
}) {
  const keys = collectSeriesKeys(children);
  return (
    <ChartDataContext.Provider value={data}>
      <ChartSeriesContext.Provider value={keys}>
        <div data-testid="composed-chart" data-chart-data={JSON.stringify(data)} data-layout={layout}>
          {children}
        </div>
      </ChartSeriesContext.Provider>
    </ChartDataContext.Provider>
  );
}

export function XAxis({
  type,
  dataKey,
  tickFormatter,
  domain,
  ticks,
  hide,
}: {
  type?: string;
  dataKey?: string;
  domain?: [number, number];
  ticks?: number[];
  tickLine?: boolean;
  axisLine?: boolean;
  minTickGap?: number;
  hide?: boolean;
  tickFormatter?(v: string | number): string;
}) {
  const data = useContext(ChartDataContext);
  if (!tickFormatter) return null;
  if (type === 'number') {
    return (
      <span
        data-testid="x-axis-sample"
        data-domain={JSON.stringify(domain ?? null)}
        data-ticks={JSON.stringify(ticks ?? null)}
        data-hide={hide ? 'true' : undefined}
      >
        {tickFormatter(1.5)} {tickFormatter(-0.01)}
      </span>
    );
  }
  const sampleVal = data[0]?.[dataKey ?? 'date'] ?? '2026-01-01';
  return (
    <span
      data-testid="x-axis-date-sample"
      data-domain={JSON.stringify(domain ?? null)}
      data-ticks={JSON.stringify(ticks ?? null)}
      data-hide={hide ? 'true' : undefined}
    >
      {tickFormatter(String(sampleVal))}
    </span>
  );
}

export function YAxis({
  dataKey,
  domain,
  ticks,
  hide,
  tickFormatter,
  tick,
}: {
  type?: string;
  dataKey?: string;
  width?: number;
  tickLine?: boolean;
  axisLine?: boolean;
  hide?: boolean;
  domain?: [number, number];
  ticks?: number[];
  tickFormatter?(v: number): string;
  tick?: (props: { x: number | string; y: number | string; payload: { value: string } }) => ReactElement;
}) {
  const data = useContext(ChartDataContext);
  if (tick && dataKey) {
    return (
      <svg data-testid="y-axis-ticks">
        {data.map((row, idx) => (
          <g key={idx}>{tick({ x: 0, y: idx * 20, payload: { value: String(row[dataKey] ?? '') } })}</g>
        ))}
      </svg>
    );
  }
  if (domain !== undefined || ticks !== undefined || tickFormatter !== undefined || hide !== undefined) {
    return (
      <span
        data-testid="y-axis-sample"
        data-domain={JSON.stringify(domain ?? null)}
        data-ticks={JSON.stringify(ticks ?? null)}
        data-hide={hide ? 'true' : undefined}
      >
        {tickFormatter ? `${tickFormatter(1.5)} ${tickFormatter(-0.01)}`.trim() : null}
      </span>
    );
  }
  return null;
}

export function ChartTooltip({ content }: { content?: ReactNode }) {
  return <div data-testid="chart-tooltip">{content}</div>;
}

export function ChartTooltipContent({
  formatter,
}: {
  formatter?: (value: unknown, name: string, item?: { payload?: Record<string, unknown> }, index?: number, payload?: unknown) => ReactNode;
}) {
  const data = useContext(ChartDataContext);
  if (!formatter) return null;
  const firstRow = data[0] ?? {};
  return (
    <div data-testid="chart-tooltip-content">
      {formatter(1.234, 'price', { payload: firstRow }, 0, firstRow)}
      {formatter(-0.001, 'fx', { payload: firstRow }, 1, firstRow)}
      {formatter(0.25, 'income', { payload: firstRow }, 2, firstRow)}
      {formatter(0.5, 'customKey', { payload: firstRow }, 3, firstRow)}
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
  const keys = useContext(ChartSeriesContext);
  const items: LegendItem[] = keys.map((k) => ({ dataKey: k, value: k }));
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

export function Scatter({ dataKey }: { dataKey?: string; [key: string]: unknown }) {
  return <span data-testid="chart-scatter" data-key={dataKey} />;
}
