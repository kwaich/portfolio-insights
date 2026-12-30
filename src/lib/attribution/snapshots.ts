import Decimal from 'decimal.js';
import type { EngineActivity } from './types';

const ZERO = new Decimal(0);

export interface SnapshotPosition {
  kind: 'security' | 'cash';
  assetId?: string | null;
  currency: string;
  quantity: string;
}

export interface SnapshotRecord {
  date: string;
  positions: SnapshotPosition[];
}

interface AggregatedPosition {
  kind: 'security' | 'cash';
  assetId: string | null;
  currency: string;
  qty: Decimal;
}

function aggregatePositions(positions: SnapshotPosition[]): Map<string, AggregatedPosition> {
  const map = new Map<string, AggregatedPosition>();
  for (const p of positions) {
    let key: string;
    let assetId: string | null = null;
    if (p.kind === 'security') {
      const id = p.assetId?.trim();
      if (!id) continue;
      key = `security:${id}`;
      assetId = id;
    } else {
      key = `cash:${p.currency}`;
    }
    const qty = new Decimal(p.quantity);
    const existing = map.get(key);
    if (existing) {
      existing.qty = existing.qty.plus(qty);
    } else {
      map.set(key, { kind: p.kind, assetId, currency: p.currency, qty });
    }
  }
  return map;
}

const byDateAsc = (a: SnapshotRecord, b: SnapshotRecord) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

/**
 * Converts periodic holdings snapshots for a `HOLDINGS`-mode account into synthetic
 * `TRANSFER_IN` / `TRANSFER_OUT` activities so the attribution engine can value and reconcile it.
 */
export function synthesizeSnapshotActivities(
  accountId: string,
  accountName: string,
  snapshots: SnapshotRecord[],
  start: string | null,
  end: string,
): { activities: EngineActivity[]; warning: string | null; included: boolean } {
  const filtered = snapshots.filter((s) => s.date <= end).sort(byDateAsc);
  if (filtered.length === 0) {
    return {
      activities: [],
      warning: `Account "${accountName}" has no snapshots on or before ${end} and is excluded.`,
      included: false,
    };
  }

  let kept: SnapshotRecord[];
  if (start !== null) {
    const beforeOrAtStart = filtered.filter((s) => s.date <= start);
    const opening = beforeOrAtStart[beforeOrAtStart.length - 1];
    const afterStart = filtered.filter((s) => s.date > start);
    kept = opening ? [opening, ...afterStart] : afterStart;
  } else {
    kept = filtered;
  }

  let prev = new Map<string, AggregatedPosition>();
  const activities: EngineActivity[] = [];

  for (const snap of kept) {
    const curr = aggregatePositions(snap.positions);
    const keys = [...new Set([...prev.keys(), ...curr.keys()])].sort();
    for (const key of keys) {
      const prevEntry = prev.get(key);
      const currEntry = curr.get(key);
      const delta = (currEntry?.qty ?? ZERO).minus(prevEntry?.qty ?? ZERO);
      if (delta.isZero()) continue;
      const meta = (currEntry ?? prevEntry)!;
      const type = delta.gt(0) ? 'TRANSFER_IN' : 'TRANSFER_OUT';
      const magnitude = delta.abs().toString();
      const id = `snap:${accountId}:${snap.date}:${key}`;
      if (meta.kind === 'security') {
        activities.push({
          id,
          date: snap.date,
          accountId,
          type,
          assetId: meta.assetId,
          quantity: magnitude,
          currency: meta.currency,
        });
      } else {
        activities.push({
          id,
          date: snap.date,
          accountId,
          type,
          assetId: null,
          amount: magnitude,
          currency: meta.currency,
        });
      }
    }
    prev = curr;
  }

  return {
    activities,
    warning: `Account "${accountName}" uses periodic snapshots; quantity changes between snapshots are treated as flows at close price (income and intra-period trades are approximate).`,
    included: true,
  };
}
