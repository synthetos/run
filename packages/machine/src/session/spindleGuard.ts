import type { JsonObject } from '@synthetos/protocol';
import { isReadAllowed } from '@synthetos/schema';
import type { Tx } from './reducers/transaction.ts';
import type { LiveState, SessionState } from './types.ts';

type Direction = 'cw' | 'ccw';
const reason = 'Turn the spindle off first.';

// This only vetoes manual starts. A commanded Off says nothing about rotor speed.
function startRefusal(live: LiveState, direction: Direction): string | undefined {
  const { manualDirection, reportedDirection } = live;
  if (manualDirection && manualDirection !== direction) return reason;
  if (reportedDirection && reportedDirection !== direction) return reason;
  return undefined;
}

export function startBlocks({ live, writing, queue, expected }: SessionState) {
  // Do not let an earlier M5 answer retire a newer direction reservation.
  if (writing?.line === 'M5' || expected.some(e => e.line === 'M5') || queue.some(e => e.line === 'M5')) {
    return { cw: reason, ccw: reason };
  }
  return { cw: startRefusal(live, 'cw'), ccw: startRefusal(live, 'ccw') };
}

// Called only for manual spindleOn bytes already validated by the line grammar.
// M7 and M8 share that intent.
export function manualWriteRefusal(live: LiveState, bytes: Uint8Array) {
  const direction = bytes[1] === '3'.charCodeAt(0) ? 'cw' : bytes[1] === '4'.charCodeAt(0) ? 'ccw' : undefined;
  if (direction && startRefusal(live, direction)) return { kind: 'denied' as const, reason };
  return undefined;
}

// A filtered report may omit spc. Ask once after the ordered M5 answer,
// even if we previously saw On. Never infer physical standstill.
export function afterManualOff(t: Tx): void {
  const { live, dialect, identity, queue } = t.s;
  if (!live.manualDirection && !live.reportedDirection) return;
  if (dialect && isReadAllowed(dialect.id, 'spc', identity?.fb)) {
    t.set({ live: { ...live, manualDirection: 'checkingOff' }, queue: [...queue, { token: 'spc', purpose: 'seed' }] });
  } else {
    // TG has no command readback. An accepted M5 ends the direction reservation.
    const { manualDirection: _manual, reportedDirection: _reported, ...rest } = live;
    t.set({ live: rest });
  }
}

export function spindleReport(live: LiveState, fields: JsonObject, direct = false): LiveState {
  const command = fields['spc'];
  if (command === 1 || command === 2) return { ...live, reportedDirection: command === 1 ? 'cw' : 'ccw' };
  if (fields['spe'] === 1 && !live.reportedDirection) return { ...live, reportedDirection: 'unknown' };
  // A zero queued before M5, its answer alone, or a heartbeat cannot release a manual start.
  if (command !== 0 || (!direct && fields['spe'] !== 0)) return live;
  const { reportedDirection: _reported, manualDirection, ...rest } = live;
  if (manualDirection && manualDirection !== 'checkingOff') return { ...rest, manualDirection };
  return rest;
}
