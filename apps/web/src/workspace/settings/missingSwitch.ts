import type { PlannedChange } from '@synthetos/schema';
import { authorizeMissingSwitch } from '../../live/missingSwitch.ts';
import type { WorkerStatus } from '../../machine-worker/rpc.ts';
import { draftStore, setDraft } from '../boardFacts.ts';
import { reviewOpen } from './reviewState.ts';

type Snapshot = WorkerStatus['session'];
let selection: { key: string; board: string; epoch: number; draft: object } | undefined;

export function stageMissingSwitch(key: string, s: Snapshot): void {
  if (!s.identity?.id || Object.keys(draftStore.value.peek()).length) return;
  setDraft(key, 0);
  selection = { key, board: s.identity.id, epoch: s.epoch, draft: draftStore.value.peek() };
  reviewOpen.value = true;
}

export function confirmMissingSwitch(changes: readonly PlannedChange[], s?: Snapshot): void {
  const selected = selection;
  selection = undefined;
  if (s && selected && selected.board === s.identity?.id && selected.epoch === s.epoch &&
      selected.draft === draftStore.value.peek() && changes[0]?.key === selected.key) authorizeMissingSwitch(changes, s);
}
