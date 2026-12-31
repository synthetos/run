import type { SnapshotMessage } from '../../../machine-worker/rpc.ts';
import type { WorkspaceModel } from '../../model.ts';
import type { MotionUi } from '../../motion.ts';
import type { Hooks } from './motionHooks.tsx';

type Snapshot = SnapshotMessage['snapshot'];

const CHECKING = /^Checking (.+) travel…$/;

function failure(snapshot: Snapshot | undefined, ui: MotionUi): string | null {
  return ui.notice?.includes(' travel') && snapshot?.notices.motion?.kind === 'refused' ? ui.notice : null;
}

/** The session's own words about a travel read: in progress, or failed. */
export function jogTravelNote(snapshot: Snapshot | undefined, ui: MotionUi): string | null {
  // The read can finish before the press reply gets back. Its progress belongs to the snapshot.
  const read = snapshot?.live.jogRead;
  if (read?.pending) return null;
  const axis = read?.axes[0];
  return axis ? `Checking ${axis.toUpperCase()} travel…` : failure(snapshot, ui);
}

/** A press refused for a travel read, and the last snapshot from before its answer. */
interface RefusedPress { readonly axis: string; readonly seen: Snapshot }

/** Remembers a press refused for a travel read, to say when the next one can work. It never jogs. */
export function refusedPress(hk: Hooks, model: WorkspaceModel | null | undefined, ui: MotionUi) {
  const snapshot = model?.live.value?.message?.snapshot;
  const [refused, setRefused] = hk.state<RefusedPress | null>(null);
  // Only a snapshot newer than the answer can tell that the read is over.
  const over = refused !== null && snapshot !== undefined && snapshot !== refused.seen && !snapshot.live.jogRead;
  const checked = over && snapshot.epoch === refused.seen.epoch && failure(snapshot, ui) === null;
  // A failed read, or another connection, is not a checked travel later either.
  const lapsed = over && !checked;
  hk.effect(() => { if (lapsed) setRefused(null); }, [lapsed]);
  return {
    note: checked && ui.enabled ? `${refused.axis} travel checked. Jog again.` : null,
    forget: () => setRefused(null),
    /** Takes the answer to a jog press. Returns the words the panel shows itself. */
    answer: (reason: string | null): string | null => {
      const axis = reason === null ? undefined : CHECKING.exec(reason)?.[1];
      const seen = model?.live.peek()?.message?.snapshot;
      setRefused(axis && seen ? { axis, seen } : null);
      return axis ? null : reason;
    },
  };
}
