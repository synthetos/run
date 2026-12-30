import { dialectById } from '@synthetos/protocol';
import { RESET_AFTER_INTERRUPTED_HOME } from '@synthetos/safety';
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
  return restingClass(s, id) && vel === 0 && hold === 0 && capacity !== undefined && qr === capacity &&
    !s.motion && !s.overlays.includes('STALE') && s.notices.motion?.kind !== 'failed';
}

function restingClass(s: Snapshot, id: string | null | undefined): boolean {
  if (s.base === 'ALARM') return false;
  const { machineClass } = s.live;
  return machineClass === 'idle' || machineClass === 'end' || (machineClass === 'programStop' && id === 'tinyg-en');
}

export const RECHECK = 'Use your E-stop if anything is unsafe. Once the machine has stopped, disconnect and connect again to check the board. Disconnect does not stop the machine.';

export function silentAdvice(view: Source | null): string {
  const first = 'Look at the machine: if it moves, use your E-stop.';
  return view?.lostJob && !view.message?.observer ? first + ' ' + RESET_AFTER_INTERRUPTED_HOME : first;
}

/** The worker alone knows whether Stop will do more than send a feedhold. */
export function orphanAdvice(s: Snapshot, history: boolean, card = false): string {
  if (!s.canStopOrphan && history && !card) return 'To clear the moves left in the board, reset or power-cycle the controller, then reload this page and connect again.';
  if (!s.canStopOrphan) return card ? RESET_AFTER_INTERRUPTED_HOME : 'To clear them, reset or power-cycle the controller, then reload this page and connect again.';
  if (s.notices.motion?.outputsPending) return 'Use Stop job to turn the spindle and coolant off.';
  if (card) return 'Use Stop job at the top first.';
  return history ? 'Use Stop job to end the moves left in the board.' : 'Use Stop job to end them.';
}
