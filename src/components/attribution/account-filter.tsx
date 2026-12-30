import type { Account } from '@wealthfolio/addon-sdk';
import { Badge, Button, Checkbox, Popover, PopoverContent, PopoverTrigger } from '@wealthfolio/ui';
import { ChevronDown } from 'lucide-react';
import { useId, useMemo, type JSX } from 'react';

function AccountRow({ account, checked, onToggle }: { account: Account; checked: boolean; onToggle: (id: string) => void }) {
  const id = useId();
  return (
    <div className="hover:bg-accent/50 flex items-center justify-between gap-2 rounded-sm px-2 py-1">
      <div className="flex min-w-0 items-center gap-2">
        <Checkbox id={id} checked={checked} onCheckedChange={() => onToggle(account.id)} />
        <label htmlFor={id} className="cursor-pointer truncate text-sm select-none">
          {account.name}
        </label>
      </div>
      {account.trackingMode === 'HOLDINGS' && (
        <Badge variant="secondary" className="text-muted-foreground shrink-0 text-[10px] font-normal">
          Holdings only
        </Badge>
      )}
    </div>
  );
}

export function AccountFilter({
  accounts,
  selectedIds,
  onChange,
}: {
  accounts: Account[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}): JSX.Element {
  const baseId = useId();
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const { groups, archived } = useMemo(() => {
    const grouped = new Map<string, Account[]>();
    const archivedList: Account[] = [];
    for (const account of accounts) {
      if (account.isArchived) {
        archivedList.push(account);
        continue;
      }
      const groupName = account.group?.trim() || 'Accounts';
      const bucket = grouped.get(groupName);
      if (bucket) bucket.push(account);
      else grouped.set(groupName, [account]);
    }
    return { groups: [...grouped.entries()], archived: archivedList };
  }, [accounts]);

  const triggerLabel = useMemo(() => {
    if (selectedIds.length === 0) return 'All accounts';
    if (selectedIds.length === 1) {
      return accounts.find((a) => a.id === selectedIds[0])?.name ?? '1 account';
    }
    return `${selectedIds.length} accounts`;
  }, [accounts, selectedIds]);

  const toggleAccount = (id: string) => {
    if (selectedSet.has(id)) {
      onChange(selectedIds.filter((x) => x !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  const toggleGroup = (members: Account[]) => {
    const memberIds = members.map((m) => m.id);
    const allSelected = memberIds.every((id) => selectedSet.has(id));
    if (allSelected) {
      const memberSet = new Set(memberIds);
      onChange(selectedIds.filter((id) => !memberSet.has(id)));
    } else {
      const next = [...selectedIds];
      for (const id of memberIds) {
        if (!selectedSet.has(id)) next.push(id);
      }
      onChange(next);
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-9 min-w-[180px] justify-between gap-2 font-normal">
          <span className="truncate">{triggerLabel}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <div className="mb-2 flex items-center justify-between border-b pb-2">
          <span className="text-muted-foreground text-xs font-medium">Filter accounts</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-auto px-2 py-0.5 text-xs"
            disabled={selectedIds.length === 0}
            onClick={() => onChange([])}
          >
            Clear (All accounts)
          </Button>
        </div>
        {accounts.length === 0 ? (
          <p className="text-muted-foreground px-2 py-3 text-sm">No accounts</p>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {groups.map(([groupName, members], idx) => {
              const allSelected = members.every((m) => selectedSet.has(m.id));
              const someSelected = members.some((m) => selectedSet.has(m.id));
              const groupChecked: boolean | 'indeterminate' = allSelected ? true : someSelected ? 'indeterminate' : false;
              const groupId = `${baseId}-group-${idx}`;
              return (
                <div key={groupName} className="space-y-0.5">
                  <div className="flex items-center gap-2 px-2 py-1">
                    <Checkbox id={groupId} checked={groupChecked} onCheckedChange={() => toggleGroup(members)} />
                    <label
                      htmlFor={groupId}
                      className="text-muted-foreground cursor-pointer text-xs font-semibold tracking-wide select-none"
                    >
                      {groupName}
                    </label>
                  </div>
                  <div className="pl-4">
                    {members.map((account) => (
                      <AccountRow key={account.id} account={account} checked={selectedSet.has(account.id)} onToggle={toggleAccount} />
                    ))}
                  </div>
                </div>
              );
            })}
            {archived.length > 0 && (
              <details className="border-t pt-2">
                <summary className="text-muted-foreground cursor-pointer px-2 py-1 text-xs font-medium select-none">
                  Archived ({archived.length})
                </summary>
                <div className="mt-1 space-y-0.5 pl-2">
                  {archived.map((account) => (
                    <AccountRow key={account.id} account={account} checked={selectedSet.has(account.id)} onToggle={toggleAccount} />
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
