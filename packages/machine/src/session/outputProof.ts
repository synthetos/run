import { jobActive } from './jobState.ts';
import type { PendingRead, SessionEffect, SessionEvent, SessionState, Transition } from './types.ts';

// Display evidence only. EN seeds all five fields at identification and
// pushes changes. TG cannot prove both coolant outputs. A filtered zero,
// an acknowledged M5/M9 or a new heartbeat cannot undo lost evidence.
function revoked(s: SessionState, before: SessionState): boolean {
  return jobActive(s) || jobActive(before) || ['PREAMBLE', 'RUNNING', 'ALARM'].includes(s.base)
    || s.overlays.some(o => ['STALE', 'LOST', 'FAULT', 'ORPHANED_MOTION'].includes(o))
    || pendingStart(s) || pendingStart(before);
}

// The board may have made an idle report before parsing the start. Include
// the transition consuming its ordered answer in the revocation window.
function pendingStart(s: SessionState): boolean {
  return (s.writing !== null && starts(s.writing)) || s.queue.some(starts) || s.expected.some(starts);
}

function starts(line: Pick<PendingRead, 'intent'>): boolean {
  return line.intent === 'spindleOn' || line.intent === 'resume';
}

const outputs = ['spe', 'spc', 'sps', 'cof', 'com'] as const;

function initialContradiction(l: SessionState['live']): boolean {
  return l.outputsOff === undefined && outputs.some(k => l[k] !== undefined && l[k] !== 0);
}

function startsOutput(e: SessionEffect): boolean {
  if (e.kind !== 'writeLine' || !e.motion) return false;
  return starts(e.motion);
}

function revokedAt(event: SessionEvent, previous = 0): number {
  return Math.max(previous, ('at' in event && event.at) || 0);
}

export function withOutputProof(before: SessionState, event: SessionEvent, result: Transition): Transition {
  const { state: s, effects } = result;
  const l = s.live;
  if (s.classification?.dialectId !== 'tinyg-en') return result;
  const off = outputs.every(k => l[k] === 0);
  const invalid = effects.some(startsOutput) || revoked(s, before) || initialContradiction(l);
  if (!invalid && l.outputsOff === undefined && !(s.base.startsWith('IDLE_') && off)) return result;
  if (!invalid && off && l.outputsOff !== undefined) return result;
  const outputsOff = !invalid && off;
  const outputsRevokedAt = revokedAt(event, l.outputsRevokedAt);
  if (l.outputsOff === outputsOff && l.outputsRevokedAt === outputsRevokedAt) return result;
  return { ...result, state: Object.freeze({ ...s, live: Object.freeze({ ...l, outputsOff, outputsRevokedAt }) }) };
}
