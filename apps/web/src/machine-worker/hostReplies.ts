import type { SessionSnapshot } from '@synthetos/machine';
import { refusal, type Denial, type MachineReply, type WorkerState } from './rpc.ts';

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
