import type { LiveView } from '../workspace/model.ts';
import type { StopBarView } from '../shell/SafetyBar.tsx';
import { jobProgress } from '../workspace/views/jobStatusProgress.ts';

type Message = NonNullable<LiveView['message']>;

type WatchState = NonNullable<Message['snapshot']['live']['machineClass']> | 'disconnected' | 'unknown' | 'stale' | 'held';
type Status = {
  kind:'status';
  state:WatchState;
  position:[number,number,number] | null;
  progress:number | null;
};

function workPosition(message: Message, elapsed: number): Status['position'] {
  const marker = message.dro.marker;
  if (!marker?.units || marker.lag === 'red' || marker.ageMs + elapsed >= message.lag.redMs) return null;
  const scale = marker.units === 'in' ? 25.4 : 1;
  const xyz: [number, number, number] = [marker.x * scale, marker.y * scale, marker.z * scale];
  return xyz.every(Number.isFinite) ? xyz : null;
}

function machineState(message: Message, band: StopBarView['band']): WatchState {
  const { live, overlays } = message.snapshot;
  if (overlays.includes('UNKNOWN')) return 'unknown';
  if (band === 'held' && (live.machineClass === 'running' || live.machineClass === 'idle')) return 'held';
  return live.machineClass ?? 'unknown';
}

/** §4.10: build the public record from primitives, never copy an RPC object. */
export function pendantView(view: LiveView, band: StopBarView['band'], now = view.now): Status {
  const message = view.message;
  if (!message || message.observer || message.snapshot.base === 'NOT_CONNECTED') {
    return { kind: 'status', state: 'disconnected', position: null, progress: null };
  }
  const { overlays, job } = message.snapshot;
  if (view.staleSince !== null || overlays.some(value => ['LOST', 'FAULT', 'STALE'].includes(value))) {
    return { kind: 'status', state: 'stale', position: null, progress: null };
  }
  return {
    kind: 'status', state: machineState(message, band),
    position: workPosition(message, now - view.receivedAt),
    progress: job ? jobProgress(job).pct : null,
  };
}
