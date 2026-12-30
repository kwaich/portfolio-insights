import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@wealthfolio/ui';
import { useMemo, type JSX } from 'react';
import type { CorrelationMatrixData, RiskRow } from '../../lib/attribution/risk';
import { clampZero } from '../../lib/format';

const MAX_MATRIX_ITEMS = 12;

interface MatrixItem {
  index: number;
  key: string;
  label: string;
  hasDiagonal: boolean;
  absRiskShare: number;
}

function formatCorr(value: number): string {
  return clampZero(value).toFixed(2).replace('-', '−');
}

export function CorrelationMatrix({ matrix, riskRows }: { matrix: CorrelationMatrixData; riskRows: RiskRow[] }): JSX.Element {
  const selected = useMemo<MatrixItem[]>(() => {
    const riskByKey = new Map(riskRows.map((row) => [row.key, row]));
    const items: MatrixItem[] = matrix.keys.map((key, index) => ({
      index,
      key,
      label: matrix.labels[index] ?? key,
      hasDiagonal: matrix.values[index]?.[index] != null,
      absRiskShare: Math.abs(riskByKey.get(key)?.riskSharePct ?? 0),
    }));
    items.sort(
      (a, b) => Number(b.hasDiagonal) - Number(a.hasDiagonal) || b.absRiskShare - a.absRiskShare || a.label.localeCompare(b.label),
    );
    return items.slice(0, MAX_MATRIX_ITEMS);
  }, [matrix, riskRows]);

  if (matrix.keys.length === 0) {
    return <p className="text-muted-foreground text-sm">No correlation data to display.</p>;
  }

  const isTruncated = matrix.keys.length > MAX_MATRIX_ITEMS;

  return (
    <div className="space-y-2">
      {isTruncated && (
        <p className="text-muted-foreground text-xs">
          Showing top {MAX_MATRIX_ITEMS} of {matrix.keys.length} items by risk share.
        </p>
      )}
      <TooltipProvider>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                <th scope="col" className="bg-card sticky left-0 z-10 p-2 text-left font-medium" aria-label="Item" />
                {selected.map((col) => (
                  <th
                    key={col.key}
                    scope="col"
                    className="text-muted-foreground truncate px-2 py-2 text-center font-medium"
                    style={{ maxWidth: '6rem' }}
                    title={col.label}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {selected.map((row) => (
                <tr key={row.key}>
                  <th
                    scope="row"
                    className="bg-card sticky left-0 z-10 max-w-36 truncate px-2 py-2 text-left font-medium whitespace-nowrap"
                    title={row.label}
                  >
                    {row.label}
                  </th>
                  {selected.map((col) => {
                    const value = matrix.values[row.index]?.[col.index] ?? null;
                    if (value === null) {
                      return (
                        <td
                          key={col.key}
                          className="border-border/50 text-muted-foreground border px-2 py-1.5 text-center font-mono tabular-nums"
                        >
                          –
                        </td>
                      );
                    }
                    const isDiagonal = row.index === col.index;
                    const formatted = formatCorr(value);
                    const opacity = Math.min(0.45, Math.abs(value) * 0.45);
                    return (
                      <td
                        key={col.key}
                        className={
                          isDiagonal
                            ? 'border-border/50 bg-muted relative border p-0 text-center font-mono tabular-nums'
                            : 'border-border/50 relative border p-0 text-center font-mono tabular-nums'
                        }
                      >
                        {!isDiagonal && (
                          <span
                            aria-hidden="true"
                            className={
                              value >= 0
                                ? 'bg-destructive pointer-events-none absolute inset-0'
                                : 'bg-success pointer-events-none absolute inset-0'
                            }
                            style={{ opacity }}
                          />
                        )}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-label={`${row.label} vs ${col.label}: ${formatted}`}
                              className="focus-visible:ring-ring relative z-[1] h-full w-full cursor-help px-2 py-1.5 font-mono tabular-nums focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none"
                            >
                              {formatted}
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>{`${row.label} vs ${col.label}: ${formatted}`}</TooltipContent>
                        </Tooltip>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </TooltipProvider>
      <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
        <span aria-hidden="true" className="bg-success inline-block h-2.5 w-2.5 rounded-sm" style={{ opacity: 0.45 }} />
        <span>−1.0 hedge · 0.0 uncorrelated · +1.0 moves together</span>
        <span aria-hidden="true" className="bg-destructive inline-block h-2.5 w-2.5 rounded-sm" style={{ opacity: 0.45 }} />
      </p>
    </div>
  );
}
