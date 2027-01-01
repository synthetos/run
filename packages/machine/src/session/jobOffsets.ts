/**
 * The offsets read again once a job has ended (done, stopped or failed). A job's own G92, G10, G54..G59 or M2/M30
 * changes the board's work offsets without a read, so `ofs`, `g92`, `coor` and g54..g59 kept the values read
 * before it; the zero check before the next Start, the offsets panel and the DRO's total read them. As one group,
 * when the board is quiet, as `seed` reads: the allow-matrix's `read` intent, as every read-back is. `unit` comes
 * first because g92 and g54..g59 are printed in it (@cite EN json_parser.c:828, config_app.c:858-871); with `dist`
 * it is also what the job card shows as the board's modes after the job, and with `plan` and `admo` what its start
 * line forecasts from (OD-19, boardModes.ts, jobModes.ts). The group is read again as a whole when a press went before
 * it (afterJobReads.ts), and when an answer was lost, until every value is newer than the job (zeroReads.ts).
 *
 * Pure: it only queues reads on the reducer's transition.
 */
import { refreshJog } from './motion/jogTravel.ts';
import { JOB_LIMITS } from './job/limits.ts';
import { liveStart } from './job/model.ts';
import { prepReads } from './job/shared.ts';
import { jobActive, patchJob, type JobTx } from './jobState.ts';
import type { PendingRead } from './types.ts';
import { jobEndTokens, offsetsUnread, unanswered, zeroUnread } from './zeroReads.ts';

export function maybeRereadOffsets(t: JobTx, allowedNow: boolean): void {
  noteJobEnd(t);
  if (!allowedNow || requestEndpoint(t) || refreshPrep(t) || !settled(t.s)) return;
  const { job } = t.s;
  if (offsetsUnread(t.s)) return readOffsets(t);
  forgetUnanswered(t);
  if (job?.offsetsReread === 'reviewAfterStop') reviewStop(t, job);
}

function noteJobEnd(t: JobTx): void {
  const ended = t.s.job?.endedAt ?? null;
  if (ended === null || ended <= (t.s.offsetsDue ?? -1)) return;
  // The zero is unknown until it is read again, never the one from before the job. `at` stays: it is still to be read.
  const ofs = t.s.values['ofs'];
  const values = ofs === undefined || ofs.at >= ended ? t.s.values : { ...t.s.values, ofs: { value: null, status: -1, at: ofs.at } };
  t.set({ offsetsDue: ended, offsetsMissed: 0, values });
}

function settled(s: JobTx['s']): boolean {
  return !jobActive(s) && s.job?.phase !== 'loading' && s.motion === null && quiet(s);
}

function readOffsets(t: JobTx): void {
  const { job, overlays, queue } = t.s;
  const first = job !== null && job.endedAt !== null && job.offsetsReread === undefined;
  // Again only on a board that answers: after a lost answer nothing is sent until it is heard from (STALE).
  if (!first && overlays.length > 0) return;
  const reads: PendingRead[] = jobEndTokens(t.s).map((token) => ({ token, purpose: 'seed', afterJob: true }));
  if (first) patchJob(t, { offsetsReread: job.phase === 'stopped' ? 'reviewAfterStop' : true });
  t.set({ queue: [...queue, ...reads] });
  t.emit({ kind: 'log', text: `job: ended; the work offsets it may have changed are read again (${reads.map((r) => r.token).join(', ')})` });
}

/** After the second try: what no press waits for is unknown, never the value from before the job. */
function forgetUnanswered(t: JobTx): void {
  const tokens = unanswered(t.s);
  if (tokens.length === 0) return;
  const at = t.s.offsetsDue as number;
  t.set({ values: { ...t.s.values, ...Object.fromEntries(tokens.map((token) => [token, { value: null, status: -1, at }])) } });
}

function reviewStop(t: JobTx, job: NonNullable<JobTx['s']['job']>): void {
  // Use the settled position and the offsets just read, without extra traffic.
  // An incomplete endpoint is no basis for a new preview. Start always checks again.
  patchJob(t, { offsetsReread: true });
  if (canReviewStop(t.s, job.endedAt as number)) {
    // With an old `ofs`, or a tool length kept, the offset in force needs the full prep reads (refreshPrep).
    const check = liveStart(t.s).toolOffset === undefined ? undefined : { purpose: 'load' as const, epoch: t.s.epoch, source: job.source };
    patchJob(t, { previousEnd: 'stopped', phase: 'loading', check });
  }
}

function canReviewStop(s: JobTx['s'], endedAt: number): boolean {
  if (s.job?.phase !== 'stopped' || !s.job.axisReadings || !readyForPosition(s) || zeroUnread(s)) return false;
  const read = s.values['mpo'];
  return s.live.awaitingAxes === undefined && read?.status === 0 && read.at >= endedAt;
}

// Filtered reports sometimes omit even a commanded jog axis. Recover it
// through the same quiet, one-shot read as homing, probe and job endpoints.
function requestEndpoint(t: JobTx): boolean {
  const { live, motion, job } = t.s;
  const atChange = job?.phase === 'toolChange' && !motion && quiet(t.s);
  if ((readyForPosition(t.s) || atChange) && refreshJog(t)) return true;
  const pending = live.awaitingAxes;
  if (pending !== 'read' && !Array.isArray(pending)) return false;
  // Resume at a tool change goes back from where the jog ended.
  if (!readyForPosition(t.s) && !(atChange && !t.s.overlays.length)) return false;
  const missingAxes = pending === 'read' ? ['x', 'y', 'z'] : pending;
  t.set({ live: { ...live, missingAxes, awaitingAxes: 'requested' }, queue: [{ token: 'mpo', purpose: 'request' }] });
  // Its answer can be refused or lost, and Resume waits for it: look again (job/readStop.ts).
  if (atChange) t.arm('job', JOB_LIMITS.drainPollMs);
  return true;
}

function quiet(s: JobTx['s']): boolean {
  return !s.queue.length && !s.writing && !s.expected.some(e => !e.late) && !s.rxm.step;
}

function readyForPosition(s: JobTx['s']): boolean {
  return s.base.startsWith('IDLE_') && s.motion === null && !jobActive(s) &&
    ['closed', 'result'].includes(s.probeZ.step) && !s.overlays.length && quiet(s);
}

// A verified re-zero after a settings write needs one full load pass.
// The final answer installs the check before this hook runs again.
function refreshPrep(t: JobTx): boolean {
  const s = t.s;
  if (!s.job?.previousEnd || s.job.check) return false;
  const busy = s.queue.some(q => q.purpose === 'jobPrep') || s.writing?.purpose === 'jobPrep'
    || s.expected.some(e => e.purpose === 'jobPrep' && !e.late);
  if (!busy) t.set({ queue: [...s.queue, ...prepReads(s)] });
  return true;
}
