/**
 * An accepted G4 may still run until the polls show the board at rest, with nothing of Run's own on the way.
 *
 * Every supported build says "running" for as long as one runs or waits in the planner (N99, the dialect's
 * `dwellReportedFrom`), so two such polls in a row end it. The first may hold a `stat` read before the G4 was accepted.
 * An older build can report idle/end and a full planner while the G4 timer still runs. ACK is acceptance, not a start
 * marker: earlier motion may delay the dwell. So there the sum of the accepted dwell times is waited out after the
 * first such poll. Any busy poll, new data ACK or Resume starts again. No unknown/external dwell duration is inferred.
 */
import { WORD } from './fileModes.ts';
import { mapStat } from '@synthetos/protocol';
import type { DwellWait, PolledValues, SessionState } from './types.ts';

export const DWELL_MARGIN_MS = 100;
export type { DwellWait } from './types.ts';
interface DwellTx { readonly s: SessionState; set(patch: Partial<SessionState>): void }

/** Only sanitized, actually acknowledged data lines enter here (comments are already stripped). */
export function acknowledgeDwell(t: DwellTx, line: string | undefined): void {
  if (line === undefined) return;
  const words = [...line.matchAll(WORD)];
  const dwell = words.some(w => w[1]?.toUpperCase() === 'G' && Number(w[2]) === 4);
  const seconds = dwell ? Number(words.find(w => w[1]?.toUpperCase() === 'P')?.[2] ?? 0) : 0;
  const durationMs = (t.s.dwellWait?.durationMs ?? 0) + Math.ceil(Math.max(0, seconds) * 1000);
  if (dwell || t.s.dwellWait != null) t.set({ dwellWait: { durationMs, until: null } });
}

/** A Resume may release a dwell that never started; time spent held cannot discharge it. */
export function restartDwellWait(t: DwellTx): void {
  if (t.s.dwellWait != null) t.set({ dwellWait: { ...t.s.dwellWait, until: null } });
}

/** How long the quiet polls must go on. 0: to the next poll. An unknown build is taken for an old one. */
function waitAtRest({ dialect, identity }: SessionState, wait: DwellWait): number {
  const reported = (identity?.fb ?? 0) >= (dialect?.caps.dwellReportedFrom ?? Infinity);
  return reported ? 0 : wait.durationMs + DWELL_MARGIN_MS;
}

/** Called before any consumer judges the completed poll. Failed/missing polls cannot prove rest. */
export function observeDwellPoll(t: DwellTx, p: PolledValues | null, at: number): void {
  const wait = t.s.dwellWait;
  if (wait == null) return;
  const s = t.s;
  const cls = s.dialect === null || p === null ? null : mapStat(s.dialect, p.stat);
  // The job never sends beyond its program-stop barrier. A real program pause can confirm
  // that barrier after the conservative interval, but an ordinary hold cannot confirm idle.
  const barrier = s.job?.stop?.kind === 'barrier' && s.job.phase === 'draining' && cls === 'programStop';
  const data = (e: { purpose: string }): boolean => ['job', 'motion', 'probeZ'].includes(e.purpose);
  const settled = !s.expected.some(e => !e.late && data(e)) && !s.queue.some(data) && (s.writing === null || !data(s.writing));
  const quiet = p !== null && (cls === 'idle' || cls === 'end' || cls === 'programStop') &&
    p.vel === 0 && (p.hold === 0 || barrier) && p.qr === s.dialect?.limits.plannerBlocks && settled;
  if (!quiet) { restartDwellWait(t); return; }
  if (wait.until === null) t.set({ dwellWait: { ...wait, until: at + waitAtRest(s, wait) } });
  else if (at >= wait.until) t.set({ dwellWait: null });
}
