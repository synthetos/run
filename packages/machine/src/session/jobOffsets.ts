/**
 * The offsets read again once a job has ended (done, stopped or failed). A job's own G92, G10, G54..G59 or M2/M30
 * changes the board's work offsets without a read, so `ofs`, `g92`, `coor` and g54..g59 kept the values read
 * before it; the zero check before the next Start, the offsets panel and the DRO's total read them. Once per job,
 * when the board is quiet, as `seed` reads: the allow-matrix's `read` intent, as every read-back is. `unit` comes
 * first because g92 and g54..g59 are printed in it (@cite EN json_parser.c:828, config_app.c:858-871); with `dist`
 * it is also what the job card shows as the board's modes after the job, and with `plan` and `admo` what its start
 * line forecasts from (OD-19, boardModes.ts, jobModes.ts).
 *
 * Pure: it only queues reads on the reducer's transition.
 */
import { refreshJog } from './motion/jogTravel.ts';
import { JOB_LIMITS } from './job/limits.ts';
import { prepReads } from './job/shared.ts';
import { isReadAllowed } from '@synthetos/schema';
import type { Dialect } from '@synthetos/protocol';
import { jobActive, patchJob, type JobTx } from './jobState.ts';
import { readAgain } from './readAgain.ts';
import type { PendingRead } from './types.ts';

export const JOB_END_OFFSET_TOKENS: readonly string[] = Object.freeze(['unit', 'dist', 'plan', 'admo', 'coor', 'ofs', 'g92', 'g54', 'g55', 'g56', 'g57', 'g58', 'g59']);

export function maybeRereadOffsets(t: JobTx, allowedNow: boolean): void {
  const s = t.s;
  if (!allowedNow || requestEndpoint(t)) return;
  const job = s.job;
  if (refreshPrep(t)) return;
  if (job === null || job.endedAt === null || job.offsetsReread === true || jobActive(s) || s.motion !== null) return;
  if (!quiet(s)) return;
  if (job.offsetsReread === 'reviewAfterStop') {
    // Use the settled position and the offsets just read, without extra traffic.
    // An incomplete endpoint is no basis for a new preview. Start always checks again.
    patchJob(t, { offsetsReread: true });
    if (canReviewStop(s, job.endedAt)) {
      patchJob(t, { previousEnd: 'stopped', phase: 'loading', check: { purpose: 'load', epoch: s.epoch, source: job.source } });
    }
    return;
  }
  const d = s.dialect as Dialect;
  const reads: PendingRead[] = JOB_END_OFFSET_TOKENS.filter((token) => isReadAllowed(d.id, token)).map((token) => ({ token, purpose: 'seed' }));
  patchJob(t, { offsetsReread: job.phase === 'stopped' ? 'reviewAfterStop' : true });
  t.set({ queue: [...s.queue, ...reads] });
  t.emit({ kind: 'log', text: `job: ended; the work offsets it may have changed are read again (${reads.map((r) => r.token).join(', ')})` });
}

function canReviewStop(s: JobTx['s'], endedAt: number): boolean {
  if (s.job?.phase !== 'stopped' || !s.job.axisReadings || !readyForPosition(s)) return false;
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
  t.set({ live: { ...live, missingAxes, awaitingAxes: 'requested' }, queue: readAgain(t.s, [{ token: 'mpo', purpose: 'request' }]) });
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
