/**
 * The connection's own reads (SAFETY §4.5b): the machine state and the report configuration at connect, and the settings
 * groups the page reads then and after a settings write. They are sent one at a time, so a line queued behind them can
 * go out more than a second after the press. A read the person asks for (the terminal, a backup) waits the same way.
 *
 * Pure.
 */
import { settingsReadGroups } from '@synthetos/schema';
import { OVERRIDE_TOKENS } from './overrides/model.ts';
import type { SessionIntent, SessionState } from './types.ts';

/** Single reads and the override poll are short, and wait for nothing. */
const SHORT: ReadonlySet<string> = new Set(['mpo', ...OVERRIDE_TOKENS]);

/** `setup`: the connection is still being set up. `read`: something else is read, and the setup is over. */
export type ReadsRunning = 'setup' | 'read';

/** A settings group this connection has no answer for yet is part of its setup. */
function firstRead(s: SessionState, token: string): boolean {
  return s.values[token] === undefined && settingsReadGroups(s.classification?.dialectId ?? '').some((g) => g.token === token);
}

/**
 * What runs, or null. `pending` alone does not count: under UNKNOWN the configuration waits for the person, who must
 * still be able to home.
 */
export function connectionReads(s: SessionState): ReadsRunning | null {
  if (s.reports.phase === 'seeding' || s.reports.phase === 'configuring') return 'setup';
  const reads = s.queue.filter((q) => q.purpose === 'request' && !SHORT.has(q.token));
  if (reads.length === 0) return null;
  return reads.some((q) => firstRead(s, q.token)) ? 'setup' : 'read';
}

/** The presses that start motion or change where zero is. */
const STARTS: ReadonlySet<SessionIntent['intent']> = new Set([
  'home', 'jog', 'goToZero', 'typedMove', 'setWorkZero', 'setMachinePosition', 'tempOffset', 'selectCoordSystem',
]);

/** A press that starts a motion or changes zero, not the renewal of a hold in progress. */
export function startsMotion(request: SessionIntent): boolean {
  return request.intent === 'probeZ' ? request.step === 'start' : STARTS.has(request.intent) && !('renew' in request);
}

/**
 * The reads a press would have to wait behind, or null: it is refused, never kept for later. A hold in progress is
 * still renewed.
 */
export function waitsForReads(s: SessionState, request: SessionIntent): ReadsRunning | null {
  return startsMotion(request) && s.motion === null ? connectionReads(s) : null;
}
