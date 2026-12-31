/**
 * One more identification after an unexpected response broke the first one off (SAFETY §4.4, amended 2026-12-30): the
 * leftover answers of a job that was cut off can do that. The FAULT stays. `!` goes out first, as for any FAULT; after a
 * quiet time the board is asked again from `{sr:null}`, with reads only, once per connection. Never after anything that
 * looks like a restart or a bootloader: then only a new Connect, with its bootloader check, talks to the board.
 */
import type { ClassifiedLine } from '@synthetos/protocol';
import type { FaultCause, ProbeProgress } from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import { dropStopWish } from './stopWish.ts';
import type { Tx } from './transaction.ts';

/** Answers still on their way arrive in this time and are dropped. */
const QUIET_MS = 500;

/** How long after an end without a board type an unexpected response still starts the second try. */
export const OPEN_MS = 1000;

/** A restart, an exception or a bootloader's `?` while the board is identified: no second try on this connection. */
export function noteRestartSign(t: Tx, event: ClassifiedLine): void {
  const identifying = t.s.probe !== null && !t.s.ready && t.s.secondTry === undefined;
  if (!identifying && t.s.secondTry !== 'open') return;
  if (event.kind !== 'Banner' && event.kind !== 'Exception' && !event.line.startsWith('?')) return;
  if (!closeSecondTry(t)) t.set({ secondTry: 'never' });
}

/** After a FAULT has latched and any `!` is out. `first`: no FAULT was latched before this one. */
export function secondTryAfterFault(t: Tx, fault: { readonly cause: FaultCause; readonly first: boolean; readonly held: boolean }, deps: ReducerDeps): void {
  if (trying(t)) {
    // Another unexpected response is as today: the questions stop, and there is no third try.
    if (fault.cause !== 'unexpectedResponse') endSecondTry(t, deps);
    return;
  }
  const probe = t.s.probe;
  if (fault.cause !== 'unexpectedResponse' || !fault.first || probe === null || !brokenOff(t)) return;
  // A restart of the first try followed a banner or a `{jv:4}` write.
  if (probe.restarts !== 0 || probe.settling !== 'none' || t.s.overlays.includes('LOST')) return;
  t.cancel('answer');
  const { stoppedByMotion: _stopped, askAfterStop: _asked, ...fresh } = probe;
  if (t.s.overlays.includes('ORPHANED_MOTION')) t.requirePositionCheck();
  t.removeOverlay('ORPHANED_MOTION');
  t.removeOverlay('READ_ONLY');
  // `normalized`: an empty answer to a question must not lead to the `{jv:4}` write.
  t.set({ base: 'IDENTIFYING', ready: false, secondTry: fault.held || t.s.stopWanted ? 'held' : 'running', queue: [], expected: [], probe: { ...fresh, normalized: true, settling: 'ready' } });
  t.emit({ kind: 'log', text: 'probe: broken off by an unexpected response; Run identifies the board once more, with reads only' });
  t.arm('settle', QUIET_MS);
}

/** The board restarted during the second try, or the link can no longer be trusted: no more questions. */
export function endSecondTry(t: Tx, deps: ReducerDeps): void {
  t.cancel('settle');
  t.cancel('answer');
  t.set({
    secondTry: 'never', ready: true, base: 'CONNECTED_UNKNOWN', queue: [], expected: [], writing: null,
    probe: { ...(t.s.probe as ProbeProgress), settling: 'none' },
    classification: { dialectId: null, mode: 'readOnly', reason: 'probeFailed', detail: 'the second identification was broken off', upgradeOffer: false },
  });
  t.addOverlay('READ_ONLY');
  dropStopWish(t);
  deps.checkUnclassifiedResting(t);
}

/** The board is being identified for the second time (not yet classified). */
export function trying(t: Tx): boolean {
  return (t.s.secondTry === 'held' || t.s.secondTry === 'running') && t.s.base === 'IDENTIFYING';
}

/**
 * After the `!` of the second try the board still reports the end of its motion. That does not stop the questions: the
 * end of the reads judges ORPHANED_MOTION.
 */
export function slowingDown(t: Tx): boolean {
  const held = t.s.secondTry === 'held' || (t.s.secondTry === 'running' && t.s.stopWanted === true);
  return held && (t.s.base === 'IDENTIFYING' || t.s.base === 'READING');
}

/**
 * The identification ended without a classified board. A leftover taken for an answer shifts the answers after it, so
 * the unexpected one can come just after the end: for `OPEN_MS` a second try can still start, and a pressed stop is kept.
 */
export function endedUnclassified(t: Tx): void {
  if (t.s.secondTry !== undefined) {
    dropStopWish(t);
    return;
  }
  t.set({ secondTry: 'open' });
  t.arm('settle', OPEN_MS);
}

/** That time is over: no second try and no full stop start by themselves any more. */
export function closeSecondTry(t: Tx): boolean {
  if (t.s.secondTry !== 'open') return false;
  t.set({ secondTry: 'never' });
  dropStopWish(t);
  return true;
}

/** Still identifying, or ended without a dialect a moment ago. */
function brokenOff(t: Tx): boolean {
  return t.s.secondTry === 'open' || (t.s.secondTry === undefined && t.s.base === 'IDENTIFYING');
}
