import type { SessionState, Transition } from './types.ts';

// Display evidence only. EN seeds all five fields at identification and
// pushes changes. TG cannot prove both coolant outputs. A filtered zero,
// an acknowledged M5/M9 or a new heartbeat cannot undo lost evidence.
function revoked(s: SessionState): boolean {
  return ['PREAMBLE', 'RUNNING', 'ALARM'].includes(s.base)
    || s.overlays.some(o => ['STALE', 'LOST', 'FAULT', 'ORPHANED_MOTION'].includes(o))
    || s.queue.some(q => q.intent === 'spindleOn');
}

export function withOutputProof(result: Transition): Transition {
  const { state: s, effects } = result;
  const l = s.live;
  if (l.outputsOff === false || s.classification?.dialectId !== 'tinyg-en') return result;
  const off = [l.spe, l.spc, l.sps, l.cof, l.com].every(v => v === 0);
  const invalid = revoked(s) || effects.some(e => e.kind === 'writeLine' && e.motion?.intent === 'spindleOn');
  if (!invalid && l.outputsOff === undefined && !(s.base.startsWith('IDLE_') && off)) return result;
  const outputsOff = !invalid && off;
  if (l.outputsOff === outputsOff) return result;
  return { ...result, state: Object.freeze({ ...s, live: Object.freeze({ ...l, outputsOff }) }) };
}
