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

export function XAxis({ tickFormatter }: { type?: string; tickFormatter?: (v: number) => string }) {
  return tickFormatter ? (
    <span data-testid="x-axis-sample">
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

export function ChartLegend({ content }: { content?: ReactNode }) {
  return <div data-testid="chart-legend">{content}</div>;
}

export function ChartLegendContent() {
  return null;
}

export function CartesianGrid(_props: { horizontal?: boolean; strokeDasharray?: string }) {
  return null;
}

export function ReferenceLine(_props: { x?: number; stroke?: string }) {
  return null;
}

export function Bar(_props: { dataKey?: string; stackId?: string; fill?: string }) {
  return null;
}
