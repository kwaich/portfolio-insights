// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeAccount } from '../../test/factories';
import { AccountFilter } from './account-filter';

const ACCOUNTS = [
  makeAccount({ id: 'r1', name: '401(k)', group: 'Retirement' }),
  makeAccount({ id: 'r2', name: 'Roth IRA', group: 'Retirement' }),
  makeAccount({ id: 'b1', name: 'Brokerage', group: '  ' }),
  makeAccount({ id: 'h1', name: 'Real Estate', group: 'Alternatives', trackingMode: 'HOLDINGS' }),
  makeAccount({ id: 'arch1', name: 'Old Checking', group: 'Banking', isArchived: true }),
];

describe('AccountFilter', () => {
  it('renders trigger label for all, single, and multiple selected accounts', () => {
    const { rerender } = render(<AccountFilter accounts={ACCOUNTS} selectedIds={[]} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'All accounts' })).toBeInTheDocument();

    rerender(<AccountFilter accounts={ACCOUNTS} selectedIds={['r1']} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: '401(k)' })).toBeInTheDocument();

    rerender(<AccountFilter accounts={ACCOUNTS} selectedIds={['missing']} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: '1 account' })).toBeInTheDocument();

    rerender(<AccountFilter accounts={ACCOUNTS} selectedIds={['r1', 'b1']} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: '2 accounts' })).toBeInTheDocument();
  });

  it('toggles all accounts in a group when clicking the group checkbox', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<AccountFilter accounts={ACCOUNTS} selectedIds={[]} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'All accounts' }));

    // Select entire Retirement group
    const groupCheckbox = screen.getByRole('checkbox', { name: 'Retirement' });
    expect(groupCheckbox).toHaveAttribute('aria-checked', 'false');
    await user.click(groupCheckbox);
    expect(onChange).toHaveBeenLastCalledWith(['r1', 'r2']);

    // Partial selection shows mixed state and clicking selects remaining members
    rerender(<AccountFilter accounts={ACCOUNTS} selectedIds={['r1', 'b1']} onChange={onChange} />);
    expect(screen.getByRole('checkbox', { name: 'Retirement' })).toHaveAttribute('aria-checked', 'mixed');
    await user.click(screen.getByRole('checkbox', { name: 'Retirement' }));
    expect(onChange).toHaveBeenLastCalledWith(['r1', 'b1', 'r2']);

    // Deselect entire Retirement group while keeping other selected accounts
    rerender(<AccountFilter accounts={ACCOUNTS} selectedIds={['r1', 'r2', 'b1']} onChange={onChange} />);
    expect(screen.getByRole('checkbox', { name: 'Retirement' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('checkbox', { name: 'Retirement' }));
    expect(onChange).toHaveBeenLastCalledWith(['b1']);
  });

  it('groups ungrouped accounts under "Accounts" and toggles individual accounts', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<AccountFilter accounts={ACCOUNTS} selectedIds={[]} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'All accounts' }));
    expect(screen.getByRole('checkbox', { name: 'Accounts' })).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Brokerage' }));
    expect(onChange).toHaveBeenLastCalledWith(['b1']);

    rerender(<AccountFilter accounts={ACCOUNTS} selectedIds={['b1']} onChange={onChange} />);
    await user.click(screen.getByRole('checkbox', { name: 'Brokerage' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('places archived accounts inside a collapsed "Archived (k)" section and allows selecting when expanded', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AccountFilter accounts={ACCOUNTS} selectedIds={[]} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'All accounts' }));

    const summary = screen.getByText('Archived (1)');
    const details = summary.closest('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');

    await user.click(summary);
    expect(details).toHaveAttribute('open');

    const archivedCheckbox = within(details!).getByRole('checkbox', { name: 'Old Checking' });
    await user.click(archivedCheckbox);
    expect(onChange).toHaveBeenCalledWith(['arch1']);
  });

  it('displays a "Holdings only" badge next to HOLDINGS-mode accounts', async () => {
    const user = userEvent.setup();
    render(<AccountFilter accounts={ACCOUNTS} selectedIds={[]} onChange={() => {}} />);

    await user.click(screen.getByRole('button', { name: 'All accounts' }));
    expect(screen.getByText('Holdings only')).toBeInTheDocument();
  });

  it('resets selectedIds to [] when clicking "Clear (All accounts)"', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AccountFilter accounts={ACCOUNTS} selectedIds={['r1', 'r2']} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: '2 accounts' }));
    await user.click(screen.getByRole('button', { name: 'Clear (All accounts)' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('renders an empty state when there are no accounts', async () => {
    const user = userEvent.setup();
    render(<AccountFilter accounts={[]} selectedIds={[]} onChange={() => {}} />);

    await user.click(screen.getByRole('button', { name: 'All accounts' }));
    expect(screen.getByText('No accounts')).toBeInTheDocument();
  });
});
