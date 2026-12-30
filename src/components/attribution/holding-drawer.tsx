import {
  Badge,
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import type Decimal from 'decimal.js';
import { useMemo, type JSX } from 'react';
import type { EngineActivity, LineResult } from '../../lib/attribution/types';
import { displayNum, fmtPct, fmtUnsignedPct, ppToneClass, priceMoveLabel, toneClass } from '../../lib/format';
import { CumulativeChart } from './cumulative-chart';

const MASK = '••••';
const qtyFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 });
const moneyAmtFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatQty(raw: string | null | undefined): string {
  if (raw == null || raw === '') return '–';
  const n = Number(raw);
  return Number.isFinite(n) ? qtyFmt.format(n) : raw;
}

function formatActivityMoney(raw: string | null | undefined, currency: string, maskMoney: boolean): string {
  if (raw == null || raw === '') return '–';
  if (maskMoney) return MASK;
  const n = Number(raw);
  return Number.isFinite(n) ? `${currency} ${moneyAmtFmt.format(n)}` : raw;
}

function formatSplitRatio(raw: string | null | undefined): string {
  if (raw == null || raw === '') return '–';
  const n = Number(raw);
  return Number.isFinite(n) ? `${qtyFmt.format(n)}×` : raw;
}

export function HoldingDrawer({
  line,
  name,
  fullName,
  baseCurrency,
  averageCapital,
  start,
  end,
  fxMove,
  activities,
  resyncPending = false,
  onResync,
  onClose,
  maskMoney = false,
}: {
  line: LineResult | null;
  name: string;
  fullName?: string;
  baseCurrency: string;
  averageCapital: Decimal;
  start: string;
  end: string;
  fxMove: string | null;
  activities: EngineActivity[];
  resyncPending?: boolean;
  onResync?: (assetId: string) => void;
  onClose: () => void;
  maskMoney?: boolean;
}): JSX.Element {
  const signedFmt = useMemo(
    () => new Intl.NumberFormat(undefined, { style: 'currency', currency: baseCurrency, signDisplay: 'exceptZero' }),
    [baseCurrency],
  );

  const periodActivities = useMemo(() => {
    if (!line) return [];
    return activities
      .filter(
        (a) => a.date > start && a.date <= end && (line.kind === 'asset' ? a.assetId === line.id : !a.assetId && a.currency === line.id),
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [activities, end, line, start]);

  const rawPriceMove = line ? priceMoveLabel(line.startPrice, line.endPrice, line.currency) : null;
  const priceMove =
    rawPriceMove && line
      ? maskMoney
        ? `${MASK} (${fmtPct(line.endPrice!.div(line.startPrice!).minus(1).times(100).toNumber())})`
        : rawPriceMove
      : null;

  const fmtMoney = (d: Decimal) => (maskMoney ? MASK : signedFmt.format(displayNum(d)));
  const moneyTone = (d: Decimal) => (maskMoney ? '' : toneClass(d, true));

  return (
    <Sheet
      open={line !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {line && (
        <SheetContent side="right" className="w-full space-y-6 overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <div className="flex flex-wrap items-center gap-2 pr-6">
              <SheetTitle>{name}</SheetTitle>
              <Badge variant="outline">{line.currency}</Badge>
              {line.closed && <Badge variant="secondary">Closed</Badge>}
            </div>
            {fullName ? (
              <SheetDescription>{fullName}</SheetDescription>
            ) : (
              <SheetDescription className="sr-only">Holding details for {name}</SheetDescription>
            )}
          </SheetHeader>

          {line.kind === 'asset' && line.gaps.length > 0 && onResync && (
            <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs">
              <span className="text-muted-foreground">
                Missing prices: {line.gaps.map((g) => `${g.from} to ${g.to} (${g.days}d)`).join(', ')}
              </span>
              <Button size="sm" variant="outline" disabled={resyncPending} onClick={() => onResync(line.id)}>
                {resyncPending ? 'Re-syncing…' : 'Re-sync prices'}
              </Button>
            </div>
          )}

          <dl className="grid grid-cols-2 gap-3 text-sm">
            {priceMove && (
              <div>
                <dt className="text-muted-foreground text-xs">Price move</dt>
                <dd className="font-medium tabular-nums">{priceMove}</dd>
              </div>
            )}
            {fxMove && (
              <div>
                <dt className="text-muted-foreground text-xs">FX move</dt>
                <dd className="font-medium tabular-nums">{fxMove}</dd>
              </div>
            )}
            <div>
              <dt className="text-muted-foreground text-xs">Average weight</dt>
              <dd className={`font-medium tabular-nums ${line.averageWeightPct == null ? 'text-muted-foreground' : ''}`}>
                {fmtUnsignedPct(line.averageWeightPct?.toNumber(), '–')}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Standalone return</dt>
              <dd className={`font-medium tabular-nums ${ppToneClass(line.standaloneReturnPct)}`}>
                {fmtPct(line.standaloneReturnPct?.toNumber(), '–')}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Gross income</dt>
              <dd className={`font-medium tabular-nums ${moneyTone(line.grossIncome)}`}>{fmtMoney(line.grossIncome)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Fees &amp; taxes</dt>
              <dd className={`font-medium tabular-nums ${moneyTone(line.feesAndTaxes)}`}>{fmtMoney(line.feesAndTaxes)}</dd>
            </div>
          </dl>

          <section className="space-y-2">
            <h3 className="text-sm font-medium">Cumulative attribution</h3>
            <CumulativeChart
              daily={line.daily}
              baseCurrency={baseCurrency}
              averageCapital={averageCapital}
              compact
              height={200}
              maskMoney={maskMoney}
            />
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-medium">Period activities</h3>
            {periodActivities.length === 0 ? (
              <p className="text-muted-foreground text-sm">No activities in this period.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Qty</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {periodActivities.map((a, idx) => (
                    <TableRow key={a.id ?? `${a.date}-${a.type}-${idx}`}>
                      <TableCell className="tabular-nums whitespace-nowrap">{a.date}</TableCell>
                      <TableCell>{a.type}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatQty(a.quantity)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatActivityMoney(a.unitPrice, a.currency, maskMoney)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {a.type === 'SPLIT' ? formatSplitRatio(a.amount) : formatActivityMoney(a.amount, a.currency, maskMoney)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
        </SheetContent>
      )}
    </Sheet>
  );
}
