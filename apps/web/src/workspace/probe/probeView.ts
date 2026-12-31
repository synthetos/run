import { probeSnapshotOf } from '../operationState.ts';
export { probeSnapshotOf, probeControlNote, probeControlReason } from '../operationState.ts';
/**
 * Probe Z (SAFETY §4.5c, H90): what the page reads of the session's probe view (`SessionSnapshot.probeZ`; `probe` is
 * the identification progress). The session decides every command again; this only keeps the card honest about
 * what it will allow.
 */
import { atToolChange } from '../toolChangeControls.ts';
import type { ProbeBlock, ProbeSnapshot } from '../../machine-worker/probeShared.ts';
import { positionReason } from '../manualPosition.ts';
import type { LiveView } from '../model.ts';

/** How far `Lift Z` raises the tool after a probe, mm (the ordinary jog, on the owner's press only). */
export const LIFT_MM = 5;

interface ProbeViewBase {
  /** The board's id, for the last plate thickness used on it. */
  readonly boardId: string | null;
  /** The last job on this board was cut off, and its position is still open. */
  readonly cutJob?: boolean;
}

/** Nothing blocks Probe Z: the session's probe view is there. Or why it can't run, with the view when there is one. */
export type ProbeView =
  | (ProbeViewBase & { readonly block: null; readonly probe: ProbeSnapshot })
  | (ProbeViewBase & { readonly block: ProbeBlock; readonly probe: ProbeSnapshot | null });

export function probeView(view: LiveView | null): ProbeView {
  const message = view?.message ?? null;
  const s = message?.snapshot ?? null;
  if (message === null || s === null || s.base === 'NOT_CONNECTED') return Object.freeze({ block: 'notConnected', probe: null, boardId: null });
  const boardId = s.identity?.id ?? null;
  const probe = probeSnapshotOf(s);
  // Until the session publishes its probe view, or without the motion release, nothing can probe.
  if (probe === null || message.motion !== true) return Object.freeze({ block: 'motionOff', probe, boardId });
  if (atToolChange(s)) return { block: 'toolChange', probe, boardId };
  if (probe.block === null && positionReason(view)) return { block: 'stale', probe, boardId };
  return Object.freeze({ block: probe.block, probe, boardId, cutJob: s.live.interruptedJob === true });
}
