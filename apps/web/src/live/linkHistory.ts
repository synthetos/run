import { dialectById } from '@synthetos/protocol';
import { RESET_AND_RECONNECT } from '@synthetos/safety';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';

/** Display only. These are sender N numbers, not file rows, completion
 * evidence or a restart ticket. Never persist or feed them to the worker. */
export interface LostJob {
  readonly boardId: string;
  readonly reported: number | null;
  readonly sent: number;
  readonly total: number;
}

export function linkHistory(previous: SnapshotMessage | null, current: SnapshotMessage, history?: LostJob): LostJob | undefined {
  const s = current.snapshot;
  if (current.observer) return undefined;
  const id = s.identity?.id;
  if (!s.overlays.includes('LOST')) {
    if (retired(s, id, history)) return undefined;
    if (s.job?.startedAt != null && s.job.endedAt == null) return undefined;
    return history;
  }
  if (!previous || previous.observer || previous.snapshot.epoch !== s.epoch || previous.snapshot.overlays.includes('LOST')) return history;
  return receipt(previous.snapshot, s) ?? history;
}

type Snapshot = SnapshotMessage['snapshot'];

function retired(s: Snapshot, id: string | undefined, history?: LostJob): boolean {
  if (id && history && id !== history.boardId) return true;
  return (s.base === 'IDLE_HOMED' || s.base === 'IDLE_UNHOMED') &&
    !s.overlays.includes('UNKNOWN') && !s.overlays.includes('ORPHANED_MOTION');
}

function receipt(prior: Snapshot, s: Snapshot): LostJob | undefined {
  const active = prior.job;
  const boardId = prior.identity?.id;
  const id = s.identity?.id;
  if (!boardId || active?.startedAt == null || active.endedAt != null || (id && id !== boardId)) return undefined;
  const job = s.job && s.job.id === active.id && s.job.hash === active.hash ? s.job : active;
  return { boardId, reported: reportedLine(job, active), sent: job.lastWrittenN ?? 0, total: job.total };
}

function reportedLine(job: NonNullable<Snapshot['job']>, prior: NonNullable<Snapshot['job']>): number | null {
  return job.stoppedAt?.n ?? job.executing?.n ?? prior.executing?.n ?? null;
}

interface Source { readonly message: SnapshotMessage | null; readonly lostJob?: LostJob }

export function historyLine(view: Source | null): string | null {
  if (!view?.message || view.message.observer || !view.lostJob) return null;
  const { message: { snapshot: s }, lostJob: history } = view;
  if (!s.classification || s.identity?.id !== history.boardId) return null;
  const parts = [history.reported === null ? 'No line reported' : 'Last reported N' + history.reported];
  if (history.sent > 0) parts.push('Last sent N' + history.sent + ' of ' + history.total);
  if (s.live.line !== undefined && s.live.line > 0 && !s.overlays.includes('LOST')) parts.push('Board now reports N' + s.live.line);
  return parts.join(' · ');
}

// Display only. The reconnect still verifies rest in the worker.
// A failed shutdown needs another Stop even with an empty planner.
export function canRecheckOrphan(s: Snapshot): boolean {
  const id = s.classification?.dialectId;
  const capacity = id ? dialectById(id)?.limits.plannerBlocks : undefined;
  const { vel, hold, qr } = s.live;
  // An empty planner does not mean the spindle and coolant are off.
  if (outputReportedOn(s.live)) return false;
  return restingClass(s, id) && vel === 0 && hold === 0 && capacity !== undefined && qr === capacity &&
    !s.motion && !s.overlays.includes('STALE') && s.notices.motion?.kind !== 'failed';
}

function outputReportedOn({ spe, spc, cof, com }: Snapshot['live']): boolean {
  return spe === 1 || (spe === undefined && !!spc) || cof === 1 || com === 1;
}

function restingClass(s: Snapshot, id: string | null | undefined): boolean {
  if (s.base === 'ALARM') return false;
  const { machineClass } = s.live;
  return machineClass === 'idle' || machineClass === 'end' || (machineClass === 'programStop' && id === 'tinyg-en');
}

export const RECHECK = 'Use your E-stop if anything is unsafe. Once the machine has stopped, disconnect and connect again to check the board. Disconnect does not stop the machine.';

export function silentAdvice(view: Source | null): string {
  const first = 'Look at the machine: if it moves, use your E-stop.';
  return view?.lostJob && !view.message?.observer ? first + ' ' + RESET_AND_RECONNECT : first;
}

/** A Stop during interrupted identification holds first. Only the worker can
 * establish that the remaining steps, including M5 and M9, are available. */
export function orphanAdvice(s: Snapshot, view: Source | null): string {
  if (view?.message?.observer) return silentAdvice(view);
  if (s.canStopOrphan) {
    if (s.notices.motion?.outputsPending) return 'Use Stop job to turn the spindle and coolant off.';
    return 'Use "Stop job" to end them with the spindle off, or reset the controller.';
  }
  return view?.message?.motion && interruptedProbe(s) ? 'Use Stop job at the top first.' : RESET_AND_RECONNECT;
}

function interruptedProbe({ base, probe, overlays, classification }: Snapshot): boolean {
  if (overlays.includes('READ_ONLY')) return false;
  // The board is known here: a report that comes now does not count for the probe any more.
  if (base === 'READING') return classification?.mode === 'full';
  return base === 'IDENTIFYING' && probe?.motionReported === true && !probe.silentTimeout && !probe.legacySyntax;
}
