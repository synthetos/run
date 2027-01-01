/**
 * What stands under the Position grid: Probe Z, or in the Zero step "Select G54 first". Probe Z sets a zero too, so
 * while the file's system is to be selected first, that button has its place. Its press is the one of the G54 button
 * in Offsets. It goes only when the board's own read shows that system (zeroSystem.ts).
 */
import { h, type ComponentChild } from 'preact';
import type { MotionCommand, SnapshotMessage } from '../../../machine-worker/rpc.ts';
import type { LiveView, WorkspaceModel } from '../../model.ts';
import { probeSnapshotOf } from '../../operationState.ts';
import { viewWait } from '../../pressWait.ts';
import { ProbeZ } from '../../probe/ProbeZ.ts';
import { selectFirstLabel, selectFirstWhy, systemBeforeZero } from '../../zeroSystem.ts';

interface Below {
  readonly model: WorkspaceModel | null;
  readonly view: LiveView | null;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly run: (command: MotionCommand) => Promise<void>;
}

export function belowPosition({ model, view, enabled, reason, run }: Below): ComponentChild {
  const snap = view?.message?.snapshot ?? null;
  const system = systemAsked(snap);
  if (system === null) return h(ProbeZ, { model });
  const blocked = viewWait(view);
  const on = enabled && blocked === null;
  return h('button', {
    type: 'button', class: 'primary', 'data-action': 'zero-select', 'data-machine-control': 'offset',
    title: on ? selectFirstWhy(snap, system) : blocked ?? reason ?? undefined,
    ...(on ? { onClick: () => void run({ op: 'selectCoord', system: Number(system.slice(1)) - 53 }) } : { disabled: true }),
  }, selectFirstLabel(system));
}

/** A selection that failed says so here, as in Offsets. "Not sent" is said by every tab already (unsentNote.ts). */
export function selectFirstNote(snap: SnapshotMessage['snapshot'] | null): string | null {
  const change = snap?.notices.change;
  if (!change || change.unsent || (change.kind !== 'failed' && change.kind !== 'refused')) return null;
  return systemAsked(snap) === null ? null : change.text;
}

function systemAsked(snap: SnapshotMessage['snapshot'] | null): string | null {
  const probe = probeSnapshotOf(snap);
  return probe === null || (probe.step === 'closed' && !probe.plateOut) ? systemBeforeZero(snap) : null;
}
