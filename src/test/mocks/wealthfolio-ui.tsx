import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type MouseEventHandler,
  type ReactNode,
  type TableHTMLAttributes,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react';
import { vi } from 'vitest';

let mockBalanceHidden = false;
export const mockToggleBalanceVisibility = vi.fn();

export function setMockBalanceHidden(hidden: boolean): void {
  mockBalanceHidden = hidden;
}

export function useBalancePrivacy(): { isBalanceHidden: boolean; toggleBalanceVisibility: () => void } {
  return {
    isBalanceHidden: mockBalanceHidden,
    toggleBalanceVisibility: mockToggleBalanceVisibility,
  };
}

type DivProps = HTMLAttributes<HTMLDivElement>;

export function Alert({ variant, children, ...props }: DivProps & { variant?: string }) {
  return (
    <div role="alert" data-variant={variant} {...props}>
      {children}
    </div>
  );
}

export function AlertTitle({ children, ...props }: DivProps) {
  return <div {...props}>{children}</div>;
}

export function AlertDescription({ children, ...props }: DivProps) {
  return <div {...props}>{children}</div>;
}

export function AnimatedToggleGroup<T extends string>({
  items,
  value,
  onValueChange,
  'aria-label': ariaLabel,
}: {
  items: { value: T; label: string }[];
  value: T | null;
  onValueChange: (value: T) => void;
  'aria-label'?: string;
  size?: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel}>
      {items.map((item) => (
        <button key={item.value} type="button" role="radio" aria-checked={value === item.value} onClick={() => onValueChange(item.value)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({
  variant,
  asChild: _asChild,
  children,
  ...props
}: HTMLAttributes<HTMLSpanElement> & {
  variant?: 'default' | 'destructive' | 'success' | 'warning' | 'outline' | 'secondary' | 'info' | null;
  asChild?: boolean;
}) {
  return (
    <span data-variant={variant ?? undefined} {...props}>
      {children}
    </span>
  );
}

export function Button({
  variant: _variant,
  size: _size,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) {
  return <button type={type} {...props} />;
}

export function Card(props: DivProps) {
  return <div {...props} />;
}

export function CardHeader(props: DivProps) {
  return <div {...props} />;
}

export function CardTitle(props: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 {...props} />;
}

export function CardContent(props: DivProps) {
  return <div {...props} />;
}

export function Checkbox({
  checked,
  defaultChecked,
  onCheckedChange,
  onClick,
  type = 'button',
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> & {
  checked?: boolean | 'indeterminate';
  defaultChecked?: boolean | 'indeterminate';
  onCheckedChange?: (checked: boolean | 'indeterminate') => void;
}) {
  const [internalChecked, setInternalChecked] = useState<boolean | 'indeterminate'>(defaultChecked ?? false);
  const isControlled = checked !== undefined;
  const current = isControlled ? checked : internalChecked;
  const ariaChecked = current === 'indeterminate' ? 'mixed' : Boolean(current);

  return (
    <button
      {...props}
      type={type}
      role="checkbox"
      aria-checked={ariaChecked}
      onClick={(e) => {
        onClick?.(e);
        const next = current !== true;
        if (!isControlled) setInternalChecked(next);
        onCheckedChange?.(next);
      }}
    />
  );
}

const toInputDate = (d?: Date) => {
  if (!d) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const fromInputDate = (value: string): Date | undefined => {
  if (!value) return undefined;
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export function DatePickerWithRange({
  date,
  onDateChange,
}: {
  date?: { from?: Date; to?: Date };
  onDateChange?: (range: { from?: Date; to?: Date } | undefined) => void;
}) {
  return (
    <div data-testid="date-range-picker">
      <input
        type="date"
        aria-label="From date"
        value={toInputDate(date?.from)}
        onChange={(e) => onDateChange?.({ from: fromInputDate(e.target.value), to: date?.to })}
      />
      <input
        type="date"
        aria-label="To date"
        value={toInputDate(date?.to)}
        onChange={(e) => onDateChange?.({ from: date?.from, to: fromInputDate(e.target.value) })}
      />
    </div>
  );
}

export function Input({ type = 'text', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input type={type} {...props} />;
}

export function Page(props: DivProps) {
  return <div {...props} />;
}

export function PageHeader({ heading, text }: { heading: string; text?: string }) {
  return (
    <header>
      <h1>{heading}</h1>
      {text && <p>{text}</p>}
    </header>
  );
}

export function PageContent(props: DivProps) {
  return <div {...props} />;
}

const PopoverContext = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({
  open: false,
  setOpen: () => {},
});

export function Popover({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  children,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  children?: ReactNode;
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  };
  return <PopoverContext.Provider value={{ open, setOpen }}>{children}</PopoverContext.Provider>;
}

export function PopoverTrigger({
  asChild,
  children,
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean; children?: ReactNode }) {
  const { open, setOpen } = useContext(PopoverContext);
  if (asChild && isValidElement<{ onClick?: MouseEventHandler<HTMLElement>; 'aria-expanded'?: boolean }>(children)) {
    return cloneElement(children, {
      'aria-expanded': open,
      onClick: (e) => {
        children.props.onClick?.(e);
        setOpen(!open);
      },
    });
  }
  return (
    <button
      {...props}
      type="button"
      aria-expanded={open}
      onClick={(e) => {
        onClick?.(e);
        setOpen(!open);
      }}
    >
      {children}
    </button>
  );
}

export function PopoverContent({
  align: _align,
  side: _side,
  sideOffset: _sideOffset,
  alignOffset: _alignOffset,
  children,
  ...props
}: DivProps & {
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  sideOffset?: number;
  alignOffset?: number;
}) {
  const { open } = useContext(PopoverContext);
  if (!open) return null;
  return <div {...props}>{children}</div>;
}

export function SelectTrigger({ children }: { children?: ReactNode; className?: string; 'aria-label'?: string }) {
  return <>{children}</>;
}

export function SelectContent({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}

export function SelectItem({ value, children }: { value: string; children?: ReactNode }) {
  return <option value={value}>{children}</option>;
}

export function SelectValue(_props: { placeholder?: string }) {
  return null;
}

function collectSelectMeta(node: ReactNode, meta: { label?: string; items: { value: string; label: ReactNode }[] }) {
  Children.forEach(node, (child) => {
    if (!isValidElement<{ children?: ReactNode; value?: string; 'aria-label'?: string }>(child)) return;
    if (child.type === SelectTrigger && child.props['aria-label']) {
      meta.label = child.props['aria-label'];
    }
    if (child.type === SelectItem && typeof child.props.value === 'string') {
      meta.items.push({ value: child.props.value, label: child.props.children });
      return;
    }
    if (child.props.children) collectSelectMeta(child.props.children, meta);
  });
}

export function Select({
  value,
  onValueChange,
  children,
}: {
  value: string;
  onValueChange: (value: string) => void;
  children?: ReactNode;
}) {
  const meta: { label?: string; items: { value: string; label: ReactNode }[] } = { items: [] };
  collectSelectMeta(children, meta);
  return (
    <select aria-label={meta.label} value={value} onChange={(e) => onValueChange(e.target.value)}>
      {meta.items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  );
}

const SheetContext = createContext<{ onOpenChange?: (open: boolean) => void }>({});

export function Sheet({ open, onOpenChange, children }: { open?: boolean; onOpenChange?: (open: boolean) => void; children?: ReactNode }) {
  useEffect(() => {
    if (open === false || !onOpenChange) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  if (open === false) return null;
  return <SheetContext.Provider value={{ onOpenChange }}>{children}</SheetContext.Provider>;
}

export function SheetContent({
  side: _side,
  showCloseButton = true,
  children,
  ...props
}: DivProps & { side?: 'top' | 'bottom' | 'left' | 'right' | null; showCloseButton?: boolean }) {
  const { onOpenChange } = useContext(SheetContext);
  return (
    <div role="dialog" aria-modal="true" {...props}>
      {children}
      {showCloseButton && (
        <button type="button" aria-label="Close" onClick={() => onOpenChange?.(false)}>
          Close
        </button>
      )}
    </div>
  );
}

export function SheetHeader(props: DivProps) {
  return <div {...props} />;
}

export function SheetTitle(props: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 {...props} />;
}

export function SheetDescription(props: HTMLAttributes<HTMLParagraphElement>) {
  return <p {...props} />;
}

export function Skeleton(props: DivProps) {
  return <div data-testid="skeleton" {...props} />;
}

export function Switch({
  checked = false,
  onCheckedChange,
  size: _size,
  type = 'button',
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> & {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  size?: 'default' | 'sm' | null;
}) {
  return <button type={type} role="switch" aria-checked={checked} onClick={() => onCheckedChange?.(!checked)} {...props} />;
}

export function Table(props: TableHTMLAttributes<HTMLTableElement>) {
  return <table {...props} />;
}

export function TableHeader(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead {...props} />;
}

export function TableBody(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody {...props} />;
}

export function TableFooter(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <tfoot {...props} />;
}

export function TableRow(props: HTMLAttributes<HTMLTableRowElement>) {
  return <tr {...props} />;
}

export function TableHead(props: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th {...props} />;
}

export function TableCell(props: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td {...props} />;
}

export function TooltipProvider({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}

export function Tooltip({ children }: { children?: ReactNode }) {
  return <span data-testid="tooltip">{children}</span>;
}

export function TooltipTrigger({ asChild, children }: { asChild?: boolean; children?: ReactNode }) {
  if (asChild && isValidElement(children)) return children;
  return <button type="button">{children}</button>;
}

export function TooltipContent({ children, ...props }: DivProps) {
  return (
    <div role="tooltip" {...props}>
      {children}
    </div>
  );
}
