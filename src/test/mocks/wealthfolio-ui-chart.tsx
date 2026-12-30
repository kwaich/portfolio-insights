import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react';

export type ChartConfig = Record<string, { label?: string; color?: string }>;

type SeriesMeta = {
  kind: 'bar' | 'area' | 'line' | 'scatter';
  dataKey: string;
  legendType?: string;
  tooltipType?: string;
};

const ChartDataContext = createContext<Array<Record<string, unknown>>>([]);
const ChartSeriesMetaContext = createContext<SeriesMeta[]>([
  { kind: 'bar', dataKey: 'price' },
  { kind: 'bar', dataKey: 'fx' },
  { kind: 'bar', dataKey: 'income' },
]);

function collectSeriesMeta(children: ReactNode): SeriesMeta[] {
  const metas: SeriesMeta[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ dataKey?: unknown; legendType?: unknown; tooltipType?: unknown }>(child)) return;
    if (typeof child.props.dataKey !== 'string') return;
    const kind =
      child.type === Bar ? 'bar' : child.type === Area ? 'area' : child.type === Line ? 'line' : child.type === Scatter ? 'scatter' : null;
    if (!kind) return;
    metas.push({
      kind,
      dataKey: child.props.dataKey,
      legendType: typeof child.props.legendType === 'string' ? child.props.legendType : undefined,
      tooltipType: typeof child.props.tooltipType === 'string' ? child.props.tooltipType : undefined,
    });
  });
  return metas.length > 0
    ? metas
    : [
        { kind: 'bar', dataKey: 'price' },
        { kind: 'bar', dataKey: 'fx' },
        { kind: 'bar', dataKey: 'income' },
      ];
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
  const metas = collectSeriesMeta(children);
  return (
    <ChartDataContext.Provider value={data}>
      <ChartSeriesMetaContext.Provider value={metas}>
        <div data-testid="bar-chart" data-chart-data={JSON.stringify(data)}>
          {children}
        </div>
      </ChartSeriesMetaContext.Provider>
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
  const metas = collectSeriesMeta(children);
  return (
    <ChartDataContext.Provider value={data}>
      <ChartSeriesMetaContext.Provider value={metas}>
        <div data-testid="composed-chart" data-chart-data={JSON.stringify(data)} data-layout={layout}>
          {children}
        </div>
      </ChartSeriesMetaContext.Provider>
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
  interval,
  hide,
  tickFormatter,
  tick,
}: {
  type?: string;
  dataKey?: string;
  width?: number;
  interval?: number | string;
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
      <svg data-testid="y-axis-ticks" data-interval={interval !== undefined ? String(interval) : undefined}>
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

type TooltipPayloadItem = {
  name: string;
  dataKey: string;
  value: unknown;
  payload: Record<string, unknown>;
  type?: string;
};

export function ChartTooltip({ content }: { content?: ReactNode }) {
  const data = useContext(ChartDataContext);
  const metas = useContext(ChartSeriesMetaContext);
  const firstRow = data[0] ?? {};
  const hasScatter = metas.some((m) => m.kind === 'scatter');
  const sampleValue = (key: string) => {
    if (key === 'price') return 1.234;
    if (key === 'fx') return -0.001;
    if (key === 'income') return 0.25;
    return firstRow[key] ?? 0.5;
  };
  const simulatedPayload: TooltipPayloadItem[] = metas.flatMap((m) => {
    if (m.kind === 'scatter') {
      return [
        { name: m.dataKey, dataKey: m.dataKey, value: firstRow[m.dataKey] ?? 1.5, payload: firstRow, type: m.tooltipType },
        { name: 'name', dataKey: 'name', value: firstRow.name ?? 'Sample', payload: firstRow, type: m.tooltipType },
      ];
    }
    return [{ name: m.dataKey, dataKey: m.dataKey, value: sampleValue(m.dataKey), payload: firstRow, type: m.tooltipType }];
  });
  if (!hasScatter) {
    simulatedPayload.push({ name: 'customKey', dataKey: 'customKey', value: 0.5, payload: firstRow });
  }
  const renderedContent = isValidElement<{ payload?: TooltipPayloadItem[] }>(content)
    ? cloneElement(content, { payload: simulatedPayload })
    : content;
  return <div data-testid="chart-tooltip">{renderedContent}</div>;
}

export function ChartTooltipContent({
  formatter,
  payload,
}: {
  formatter?: (value: unknown, name: string, item?: { payload?: Record<string, unknown> }, index?: number, payload?: unknown) => ReactNode;
  payload?: TooltipPayloadItem[];
}) {
  const data = useContext(ChartDataContext);
  if (!formatter) return null;
  const firstRow = data[0] ?? {};
  const items: TooltipPayloadItem[] = payload ?? [
    { name: 'price', dataKey: 'price', value: 1.234, payload: firstRow },
    { name: 'fx', dataKey: 'fx', value: -0.001, payload: firstRow },
    { name: 'income', dataKey: 'income', value: 0.25, payload: firstRow },
    { name: 'customKey', dataKey: 'customKey', value: 0.5, payload: firstRow },
  ];
  return (
    <div data-testid="chart-tooltip-content">
      {items.map((item, idx) => (
        <div key={`${item.dataKey}-${idx}`} data-tooltip-item={item.name}>
          {formatter(item.value, item.name, { payload: item.payload }, idx, items)}
        </div>
      ))}
    </div>
  );
}

type LegendItem = { dataKey: string; value: string; type?: string };

/** Emulates recharts' Legend ordering: alphabetical by default, `itemSorter` overrides, `null` keeps bar order. */
export function ChartLegend({
  content,
  itemSorter,
}: {
  content?: ReactNode;
  itemSorter?: 'value' | 'dataKey' | ((item: LegendItem) => number | string) | null;
}) {
  const metas = useContext(ChartSeriesMetaContext);
  const items: LegendItem[] = metas.map((m) => ({
    dataKey: m.dataKey,
    value: m.dataKey,
    ...(m.legendType ? { type: m.legendType } : {}),
  }));
  let ordered = [...items].sort((a, b) => a.value.localeCompare(b.value));
  if (itemSorter === null) ordered = items;
  else if (typeof itemSorter === 'function') {
    const sorter = itemSorter;
    ordered = [...items].sort((a, b) => (sorter(a) < sorter(b) ? -1 : sorter(a) > sorter(b) ? 1 : 0));
  }
  const renderedContent = isValidElement<{ payload?: LegendItem[] }>(content) ? cloneElement(content, { payload: ordered }) : content;
  const visibleOrder = ordered
    .filter((i) => i.type !== 'none')
    .map((i) => i.dataKey)
    .join(',');
  return (
    <div data-testid="chart-legend" data-legend-order={visibleOrder}>
      {renderedContent}
    </div>
  );
}

export function ChartLegendContent({ payload }: { payload?: Array<{ dataKey?: unknown; value?: unknown; type?: string }> }) {
  if (!payload || payload.length === 0) return null;
  return (
    <div data-testid="chart-legend-content" data-legend-keys={payload.map((i) => String(i.dataKey ?? '')).join(',')}>
      {payload.map((i) => String(i.value ?? i.dataKey ?? '')).join(', ')}
    </div>
  );
}

export function CartesianGrid(_props: { horizontal?: boolean; vertical?: boolean; strokeDasharray?: string }) {
  return null;
}

export function ReferenceLine(_props: { x?: number; y?: number; stroke?: string }) {
  return null;
}

export function Bar(_props: { dataKey?: string; stackId?: string; fill?: string; isAnimationActive?: boolean }) {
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
