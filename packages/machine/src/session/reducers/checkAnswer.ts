/**
 * The board's answer to the bare `S` of Run's own bootloader check (SAFETY §3, H92). It can wait behind the lines of
 * a job that was cut off and come seconds after the check. If the check ended without it, one such answer is dropped.
 * That ends at a firmware banner, and when this connection first writes anything other than a read or `!`.
 */
import type { Response } from '@synthetos/protocol';
import type { SessionEffect, SessionState } from '../types.ts';

/** The reducer's transition, as this module uses it (transaction.ts imports this file: no cycles). */
interface CheckTx {
  readonly s: SessionState;
  readonly fx: readonly SessionEffect[];
  set(patch: Partial<SessionState>): void;
  emit(effect: SessionEffect): void;
}

/** The firmware's status for a line it could not read as a command. */
const UNRECOGNIZED = 102;

/** Drops `r` when it is the answer the check did not get. It never counts as the answer to a read. */
export function dropCheckAnswer(t: CheckTx, r: Response): boolean {
  if (!isCheckAnswer(t.s, r)) return false;
  t.set({ checkAnswerOwed: false });
  t.emit({ kind: 'log', text: `the late answer to the S of the bootloader check, dropped: ${r.line.slice(0, 80)}` });
  return true;
}

function isCheckAnswer(s: SessionState, r: Response): boolean {
  return s.checkAnswerOwed === true && r.tid === undefined && r.footer.status === UNRECOGNIZED && Object.keys(r.r).every((k) => k === 'n');
}

/** Run at the end of every transition: a write that is not a read or `!` ends the wait. */
export function endCheckAnswer(t: CheckTx): void {
  if (t.s.checkAnswerOwed === true && t.fx.some(endsWait)) t.set({ checkAnswerOwed: false });
}

/** A read is the one line written with neither a motion line's mark nor an intent (writing.ts, writeMetadata). */
function endsWait(effect: SessionEffect): boolean {
  if (effect.kind === 'writeRealtime') return effect.name !== 'feedhold';
  return effect.kind === 'writeLine' && (effect.motion !== undefined || effect.intent !== undefined);
}
