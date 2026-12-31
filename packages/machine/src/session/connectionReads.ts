/**
 * The connection's own reads (SAFETY §4.5b): the machine state and the report configuration at connect, and the settings
 * groups the page reads then and after a settings write. They are sent one at a time, so a line queued behind them can
 * go out more than a second after the press.
 *
 * Pure.
 */
import { OVERRIDE_TOKENS } from './overrides/model.ts';
import type { SessionIntent, SessionState } from './types.ts';

/** Single reads and the override poll are short, and wait for nothing. */
const SHORT: ReadonlySet<string> = new Set(['mpo', ...OVERRIDE_TOKENS]);

/**
 * True while they run. `pending` alone does not count: under UNKNOWN the configuration waits for the person, who must
 * still be able to home.
 */
export function connectionReads(s: SessionState): boolean {
  if (s.reports.phase === 'seeding' || s.reports.phase === 'configuring') return true;
  return s.queue.some((q) => q.purpose === 'request' && !SHORT.has(q.token));
}

const STARTS: ReadonlySet<SessionIntent['intent']> = new Set(['home', 'jog', 'goToZero', 'setWorkZero', 'typedMove']);

/** A press that starts a motion or sets zero, not the renewal of a hold in progress. */
export function startsMotion(request: SessionIntent): boolean {
  return STARTS.has(request.intent) && !('renew' in request);
}

/** A press that would have to wait behind them: refused, never kept for later. A hold in progress is still renewed. */
export function waitsForReads(s: SessionState, request: SessionIntent): boolean {
  return startsMotion(request) && s.motion === null && connectionReads(s);
}
