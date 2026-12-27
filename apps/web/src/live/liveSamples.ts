/**
 * The Live job tab's status-report history and the preview's live marker (live/mount.ts). Both are
 * derived from snapshots only; nothing here talks to the worker.
 */
import { lagAt } from '../machine-ui/Dro.tsx';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import type { LiveMarkerView } from '../preview/PreviewPanel.tsx';
import type { LiveSample } from '../workspace/model.ts';

/** How much status-report history the Live job tab keeps. */
export const SAMPLE_WINDOW_MS = 60_000;

/** Keeps the last minute of distinct samples for the current link; a new link epoch starts empty. */
export class SampleWindow {
  #epoch = -1;
  #samples: LiveSample[] = [];

  get samples(): LiveSample[] { return this.#samples; }

  add(message: SnapshotMessage, at: number): void {
    const s = message.snapshot;
    if (s.epoch !== this.#epoch) {
      this.#epoch = s.epoch;
      this.#samples = [];
    }
    if (s.base === 'NOT_CONNECTED') return;
    const live = s.live;
    const next: LiveSample = { t: at, line: live.line ?? null, feed: live.feed ?? null, vel: live.vel ?? null, qr: live.qr ?? null, stat: live.stat ?? null };
    const last = this.#samples.at(-1);
    if (last !== undefined && sameSample(last, next) && at - last.t < 1000) return;
    this.#samples = [...this.#samples.filter((x) => at - x.t <= SAMPLE_WINDOW_MS), next];
  }
}

function sameSample(a: LiveSample, b: LiveSample): boolean {
  return a.line === b.line && a.feed === b.feed && a.vel === b.vel && a.qr === b.qr && a.stat === b.stat;
}

/** The marker the preview draws: the board's reported position, aged by the time since the snapshot arrived. */
export function markerFrom(message: SnapshotMessage | null, receivedAt: number, now: number): LiveMarkerView | null {
  const m = message?.dro.marker ?? null;
  if (message === null || m === null) return null;
  const ageMs = m.ageMs + (now - receivedAt);
  return { x: m.x, y: m.y, z: m.z, units: m.units, g92: m.g92, ageMs, lag: lagAt(ageMs, message.snapshot.overlays.includes('STALE'), message.lag) };
}
