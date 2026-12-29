import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from '@wealthfolio/ui';
import { Copy, Download } from 'lucide-react';
import { useId, type JSX } from 'react';

export function TableToolbar({
  search,
  onSearchChange,
  currency,
  onCurrencyChange,
  currencies,
  hideCash,
  onHideCashChange,
  hideClosed,
  onHideClosedChange,
  showCashAndClosedToggles,
  onExportCsv,
  onCopyCsv,
  disableExport = false,
  disableExportTitle,
}: {
  search: string;
  onSearchChange: (v: string) => void;
  currency: string;
  onCurrencyChange: (v: string) => void;
  currencies: string[];
  hideCash: boolean;
  onHideCashChange: (v: boolean) => void;
  hideClosed: boolean;
  onHideClosedChange: (v: boolean) => void;
  showCashAndClosedToggles: boolean;
  onExportCsv: () => void;
  onCopyCsv: () => void;
  disableExport?: boolean;
  disableExportTitle?: string;
}): JSX.Element {
  const hideCashId = useId();
  const hideClosedId = useId();

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search holdings…"
          aria-label="Search holdings"
          className="h-8 w-48 sm:w-56"
        />
        <Select value={currency} onValueChange={onCurrencyChange}>
          <SelectTrigger className="h-8 w-[140px]" aria-label="Currency">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All currencies</SelectItem>
            {currencies.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {showCashAndClosedToggles && (
          <>
            <div className="flex items-center gap-2">
              <Switch id={hideCashId} size="sm" checked={hideCash} onCheckedChange={onHideCashChange} aria-label="Hide cash" />
              <label htmlFor={hideCashId} className="cursor-pointer text-sm select-none">
                Hide cash
              </label>
            </div>
            <div className="flex items-center gap-2">
              <Switch id={hideClosedId} size="sm" checked={hideClosed} onCheckedChange={onHideClosedChange} aria-label="Hide closed" />
              <label htmlFor={hideClosedId} className="cursor-pointer text-sm select-none">
                Hide closed
              </label>
            </div>
          </>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onExportCsv}
          disabled={disableExport}
          title={disableExport ? disableExportTitle : undefined}
          aria-label="Export CSV"
        >
          <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Export CSV
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onCopyCsv}
          disabled={disableExport}
          title={disableExport ? disableExportTitle : undefined}
          aria-label="Copy CSV"
        >
          <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Copy CSV
        </Button>
      </div>
    </div>
  );
}
