// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TableToolbar } from './table-toolbar';

describe('TableToolbar', () => {
  it('renders filter controls and triggers callbacks', async () => {
    const user = userEvent.setup();
    const onSearchChange = vi.fn();
    const onCurrencyChange = vi.fn();
    const onHideCashChange = vi.fn();
    const onHideClosedChange = vi.fn();
    const onExportCsv = vi.fn();
    const onCopyCsv = vi.fn();

    render(
      <TableToolbar
        search=""
        onSearchChange={onSearchChange}
        currency="all"
        onCurrencyChange={onCurrencyChange}
        currencies={['USD', 'SGD']}
        hideCash={false}
        onHideCashChange={onHideCashChange}
        hideClosed={false}
        onHideClosedChange={onHideClosedChange}
        showCashAndClosedToggles={true}
        onExportCsv={onExportCsv}
        onCopyCsv={onCopyCsv}
      />,
    );

    const searchInput = screen.getByLabelText('Search holdings');
    await user.type(searchInput, 'A');
    expect(onSearchChange).toHaveBeenCalledWith('A');

    const currencySelect = screen.getByLabelText('Currency');
    await user.selectOptions(currencySelect, 'USD');
    expect(onCurrencyChange).toHaveBeenCalledWith('USD');

    await user.click(screen.getByRole('switch', { name: 'Hide cash' }));
    expect(onHideCashChange).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole('switch', { name: 'Hide closed' }));
    expect(onHideClosedChange).toHaveBeenCalledWith(true);

    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(onExportCsv).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Copy CSV' }));
    expect(onCopyCsv).toHaveBeenCalledTimes(1);
  });

  it('hides cash/closed switches when showCashAndClosedToggles is false and disables export buttons when disableExport is true', () => {
    render(
      <TableToolbar
        search="AAPL"
        onSearchChange={() => {}}
        currency="USD"
        onCurrencyChange={() => {}}
        currencies={['USD']}
        hideCash={true}
        onHideCashChange={() => {}}
        hideClosed={true}
        onHideClosedChange={() => {}}
        showCashAndClosedToggles={false}
        onExportCsv={() => {}}
        onCopyCsv={() => {}}
        disableExport={true}
      />,
    );

    expect(screen.queryByRole('switch', { name: 'Hide cash' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Hide closed' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Copy CSV' })).toBeDisabled();
  });
});
