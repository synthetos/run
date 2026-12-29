import { effect, signal, untracked } from '@preact/signals';
import { settingsReadGroups } from '@synthetos/schema';
import type { WorkspaceModel } from '../model.ts';
import { editBlocked } from './editGate.ts';
import { pendingPlan, settingsWriteBlocked } from './pending.ts';
import { confirming, reviewOpen } from './reviewState.ts';

// Ask once per group per review. Use the same allowlisted reads as the backup,
// so a missing member is checked in the form the backup must also contain.
export function watchReviewReads(model: WorkspaceModel): () => void {
  const busy = signal(false);
  const attempted = new Set<string>();
  return effect(() => {
    if (reverseReview(model)) return;
    if (!reviewOpen.value) { attempted.clear(); return; }
    if (busy.value || confirming.value !== false) return;
    const view = model.live.value;
    const dialect = view.readout.dialectId;
    const actions = model.actions.value;
    if (!dialect || !actions || editBlocked(view) || settingsWriteBlocked(view)) return;
    const plan = pendingPlan(view);
    if (!plan?.ok) return;
    const missing = plan.changes.filter(c => typeof c.from !== 'number');
    if (!missing.length) return;
    const group = settingsReadGroups(dialect).find(g => !attempted.has(g.token) && missing.some(c => g.members.includes(c.key)));
    if (!group) return;
    attempted.add(group.token);
    busy.value = true;
    // Only the worker snapshot can supply the value. A refusal leaves Apply blocked.
    untracked(() => void actions.consoleRead(group.token).finally(() => { busy.value = false; }));
  });
}

function reverseReview(model: WorkspaceModel): boolean {
  const selected = confirming.value;
  if (typeof selected !== 'object') return false;
  const state = model.live.value.apply;
  if (!((state.kind === 'done' || state.kind === 'failed') && state.revert === selected.plan)) confirming.value = false;
  return true;
}
