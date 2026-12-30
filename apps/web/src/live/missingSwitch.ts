import type { PlannedChange } from '@synthetos/schema';
import type { WorkerStatus } from '../machine-worker/rpc.ts';

type Snapshot = WorkerStatus['session'];
const confirmations = new WeakMap<readonly PlannedChange[], { board: string; epoch: number }>();

// Never persist consent in a draft or transfer it to a different review.
export function authorizeMissingSwitch(changes: readonly PlannedChange[], s: Snapshot): void {
  const c = changes[0];
  if (changes.length === 1 && c?.from === 1 && c.to === 0 && c.risk.highRisk && s.identity?.id)
    confirmations.set(changes, { board: s.identity.id, epoch: s.epoch });
}

export function takeMissingSwitch(changes: readonly PlannedChange[], s: Snapshot): boolean {
  const consent = confirmations.get(changes);
  confirmations.delete(changes);
  return !!consent && s.identity?.id === consent.board && s.epoch === consent.epoch;
}
