import type { SessionExecutor, SessionSnapshot } from '@synthetos/machine';
import { RPC_VERSION, refusal, type Denial, type MachineReply, type SnapshotMessage, type WorkerState } from './rpc.ts';

/** Snapshots are posted at most 20 times per second (OLD-TP §4.2). */
export const SNAPSHOT_INTERVAL_MS = 50;

/** Where a subscriber's snapshots go (a MessagePort in the worker). */
export interface SnapshotPort {
  postMessage(message: SnapshotMessage): void;
}

export function denied(kind: 'open' | 'close' | 'intent' | 'read' | 'motion' | 'settingWrite' | 'job' | 'flash', decision: Denial): MachineReply {
  return refusal(kind, 'denied', decision.reason, decision);
}

/** The Phase 0 link words, from the session snapshot. */
export function workerState(snapshot: SessionSnapshot): WorkerState {
  if (snapshot.overlays.includes('LOST')) return 'lost';
  if (snapshot.base === 'NOT_CONNECTED') return 'idle';
  if (snapshot.base === 'PORT_REQUEST' || snapshot.base === 'OPENING') return 'opening';
  return 'open';
}

export function openReply(outcome: Awaited<ReturnType<SessionExecutor['connect']>>): MachineReply {
  if (outcome.ok) return Object.freeze({ v: RPC_VERSION, ok: true, kind: 'open', info: outcome.info });
  if (outcome.code === 'denied') return denied('open', outcome.decision);
  return refusal('open', outcome.code, outcome.reason);
}

export function missingPort(source: string): MachineReply {
  return refusal('open', 'unavailable', source === 'none' ? 'this build cannot connect to a controller' : 'no port was chosen');
}
