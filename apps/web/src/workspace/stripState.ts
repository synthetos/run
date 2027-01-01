import { stalledHomeReport, strandedSearch } from './interruptedSearch.ts';
import { pendingRestore, pendingUpdate } from './pendingUpdate.ts';
import { canRecheckOrphan, historyLine, orphanAdvice, RECHECK, silentAdvice } from '../live/linkHistory.ts';
import { FAILED_HOME_ADVICE, STOP_TEXT, w12, w48, w50, w6CutJobStrip, w6LostStrip, w6SpindleOn, w6Strip } from '@synthetos/safety';
import type { LiveView } from './model.ts';
import { UNEXPECTED_REPLY, identificationAdvice, unconfirmedMotion } from '../report/notice.ts';
import { readOnlyPill, readOnlyStrip, updateFixes } from './readOnlyState.ts';
import { readOnlyWhy } from './readOnlyWhy.ts';
import { liftResult, SAFE_Z_TEXT } from './safeZText.ts';
import type { Readout } from './spindleReadout.ts';

export type StripTone = 'off' | 'live' | 'run' | 'hold' | 'alarm' | 'warn';

export interface StripStatus {
  readonly stopPriority?: boolean;
  readonly connected: boolean;
  readonly title: string;
  readonly name: string;
  readonly tone: StripTone;
  /** `help`: the pill's words open the details on demand; the strip then shows `text` only when it fits whole. */
  readonly pill: { readonly text: string; readonly tone: 'live' | 'warn' | 'danger' | 'ok'; readonly help?: string } | null;
  readonly text: string | null;
  readonly readouts: readonly Readout[];
  /** The board reports the spindle on (`spe` 1): only picks the held wording "Paused · spindle still on". */
  readonly spindleOn: boolean;
}

type Snapshot = NonNullable<LiveView['message']>['snapshot'];
type Base = Pick<StripStatus, 'connected' | 'name' | 'readouts' | 'spindleOn'>;

const MOVING = new Set(['running', 'jogging', 'homing', 'probing']);
const ALARM = new Set(['alarm', 'shutdown', 'panic', 'softAlarm', 'interlock']);

/**
 * "Update required" is a warning; other read-only pills keep the live tone. The pill opens the strip text and the
 * long reason on demand, so nothing is lost when the strip has no room for its text at 1280 (owner 149).
 */
function readOnlyStripPill(s: NonNullable<LiveView['message']>['snapshot'], text: string): StripStatus['pill'] {
  return { text: readOnlyPill(s), tone: updateFixes(s) ? 'warn' : 'live', help: `${text}. ${readOnlyWhy(s)}` };
}

/** A board below the minimum: "Update required" with W50 behind it; the strip shows W50 only when it fits whole. */
function oldFirmwareWords(words: string): Pick<StripStatus, 'pill' | 'text'> {
  return { pill: { text: 'Update required', tone: 'warn', help: words }, text: words };
}

/** The verified release list, when the firmware hub has loaded it (it names the update target). */
function readOnlyReleases(view: LiveView): import('@synthetos/protocol').FirmwareReleases | null {
  const releases = view.firmware?.releases ?? null;
  return releases !== null && releases.ok ? releases.list : null;
}

function orphanStatus(s: Snapshot, base: Base, view: LiveView): StripStatus {
  const history = historyLine(view);
  const reason = unconfirmedMotion(s);
  if (reason !== null) return { ...base, title: reason, tone: 'alarm', pill: { text: 'Check the machine', tone: 'danger' }, text: s.probe?.legacySyntax ? identificationAdvice(s) : silentAdvice(view) };
  if (history) {
    const recovery = pendingUpdate(view);
    const advice = view.message?.observer ? silentAdvice(view) : silentAdvice(null) + ' ' + orphanAdvice(s, true);
    return { ...base, title: recovery ?? 'Job connection lost', tone: 'alarm', pill: { text: 'Check the machine', tone: 'danger' },
      text: !recovery && canRecheckOrphan(s) ? RECHECK : advice };
  }
  return { ...base, title: "Moves this page didn't send", tone: 'alarm', pill: { text: 'Check the machine', tone: 'danger' }, text: "Look at the machine: if it moves, use your E-stop. The board reported being paused, moving or holding queued moves that this page didn't send. " +
    (view.message?.observer ? '' : orphanAdvice(s, false)) };
}

function stopStatus(s: Snapshot, base: Base, view: LiveView): StripStatus | null {
  const o = s.overlays;
  if (o.includes('LOST')) return { ...base, stopPriority: true, title: 'Connection lost', tone: 'alarm', pill: { text: 'Lost', tone: 'danger' }, text: 'The machine may still be moving. Use your E-stop if anything is unsafe.' };
  if (s.motion?.outputsUnconfirmed && !o.includes('FAULT')) return { ...base, stopPriority: true, title: 'Stopping', tone: 'warn', pill: null, text: s.outputsMayBeOn ?? idleNotice(s) };
  // From what the board still owes, never from the last message: the window that says it too may be hidden (MW-4).
  if (o.includes('FAULT') && s.outputsMayBeOn !== undefined && s.fault?.detail !== w12()) {
    return { ...base, stopPriority: true, title: 'Fault', tone: 'alarm', pill: { text: 'Fault', tone: 'danger' }, text: s.outputsMayBeOn };
  }
  if (o.includes('FAULT')) return { ...base, stopPriority: s.fault?.cause === 'stopNotConfirmed', title: 'Fault', tone: 'alarm', pill: { text: 'Fault', tone: 'danger' }, text: faultText(s) };
  if (o.includes('ORPHANED_MOTION')) return { ...orphanStatus(s, base, view), stopPriority: true };
  return null;
}

function linkStatus(s: Snapshot, base: Base, view: LiveView): StripStatus | null {
  const priority = stopStatus(s, base, view);
  if (priority) return priority;
  const o = s.overlays;
  if (s.base === 'OPENING' || s.base === 'PORT_REQUEST' || s.base === 'IDENTIFYING') return { ...base, title: 'Identifying the board', tone: 'live', pill: null, text: s.probe === null ? 'Asking the board what it is…' : `Asking the board what it is: ${s.probe.answered} of ${s.probe.of} answers` };
  if (s.base === 'READING') return { ...base, title: 'Reading the board', tone: 'live', pill: null, text: 'Reading state and settings. Nothing is written.' };
  if (s.base === 'BLOCKED') return { ...base, title: 'Not the selected board', tone: 'alarm', pill: { text: 'Blocked', tone: 'danger' }, text: 'Nothing is sent to this board.' };
  // Push-driven (amendment 2026-11-02): neither a report nor a heartbeat for the silence window. The link is suspect.
  if (o.includes('STALE')) return { ...base, title: 'No reports from the board', tone: 'warn', pill: { text: 'Stale', tone: 'warn' }, text: outputsPendingText(s) ?? 'Nothing has arrived from the board for a while. Commands are blocked; what you see may be out of date.' };
  return null;
}

// A G4 dwell keeps stat 5 with zero velocity. No file line can be inferred from that.
function runningAtZeroSpeed(s: Snapshot): boolean {
  return s.live.machineClass === 'running' && s.job?.phase === 'running' && s.live.vel === 0;
}

function moving(s: Snapshot): boolean {
  const cls = s.live.machineClass;
  return cls !== undefined && MOVING.has(cls) && !strandedSearch(s);
}

function interruptedText(s: Snapshot, detail: string): string {
  return stalledHomeReport(s) ? FAILED_HOME_ADVICE : detail;
}


/** A job that was cut off says more than how the link ended, so it comes first. */
function unknownText(s: Snapshot, lostHere: boolean): string {
  if (s.live.interruptedJob) return w6CutJobStrip();
  if (!s.notices.previousLiveSession) return 'The machine is not homed: home again before relying on positions.';
  return lostHere ? w6LostStrip() : w6Strip();
}

/** In a job the line does not come and go between its moves and its dwells. */
function movingText(s: Snapshot): string | null {
  if (stalledHomeReport(s)) return FAILED_HOME_ADVICE;
  return jobRuns(s) ? s.outputsMayBeOn ?? null : null;
}

function motionStatus(s: Snapshot, base: Base, lostHere: boolean): StripStatus | null {
  // Phase 2 (SAFETY §4.4): the Stop job sequence, from the session's own state; never "requested".
  if (s.base === 'STOPPING_JOB') return { ...base, title: 'Stopping', tone: 'run', pill: null, text: stoppingText(s) };
  if (s.base === 'HOMING') return { ...base, title: 'Homing', tone: 'run', pill: null, text: 'Each axis moves to its switch. Pause or Stop job ends it.' };
  const cls = s.live.machineClass;
  if (runningAtZeroSpeed(s)) return { ...base, title: 'Running', tone: 'run', pill: null, text: s.outputsMayBeOn ?? null };
  if (moving(s)) return { ...base, title: 'Moving', tone: 'run', pill: null, text: movingText(s) };
  if (s.live.interruptedHome && s.notices.change?.kind === 'failed') {
    return { ...base, title: 'Connected · state unknown', tone: 'warn', pill: { text: 'Unknown', tone: 'warn' }, text: interruptedText(s, s.notices.change.text) };
  }
  // A hold reported by the board is never "Machine idle" (first-time walk 2026-11-08, S3). A LIVE tab's own Pause
  // band says the same (MachineStrip); this covers any view of a held machine without that band.
  if (cls === 'held') return { ...base, title: base.spindleOn ? STOP_TEXT.pausedSpindleOn : STOP_TEXT.paused, tone: 'hold', pill: null, text: idleNotice(s) };
  if (cls !== undefined && ALARM.has(cls)) return { ...base, title: 'Alarm', tone: 'alarm', pill: { text: 'Alarm', tone: 'danger' }, text: 'The controller reports an alarm. Check the machine.' };
  if (s.overlays.includes('UNKNOWN')) return { ...base, title: 'Connected · state unknown', tone: 'warn', pill: { text: 'Unknown', tone: 'warn' }, text: outputsPendingText(s) ?? [liftResult(s), unknownText(s, lostHere), spindleNote(s, base)].filter(Boolean).join(' ') };
  return null;
}

/** At rest with no job running here, the board's own report that the spindle is on (W6 as amended 2026-12-30). */
function spindleNote(s: Snapshot, base: Base): string | null {
  return base.spindleOn && !jobRuns(s) && s.motion == null ? w6SpindleOn() : null;
}

function jobRuns(s: Snapshot): boolean {
  return s.job?.startedAt != null && s.job.endedAt == null;
}

function updateStatus(view: LiveView, base: Base): StripStatus | null {
  // The post-flash lock and the old-firmware gate, decided by the worker (it refuses jobs, jog and settings writes).
  const text = pendingRestore(view);
  if (text) {
    return { ...base, title: 'Updated · checks pending', tone: 'warn', pill: { text: 'Locked', tone: 'warn' }, text };
  }
  const old = view.message?.oldFirmware ?? null;
  // The same two words as the Position card (review 2026-11-18); W50 itself unchanged, whole or hidden, and in the pill's help.
  if (old !== null) return { ...base, title: 'Firmware update needed', tone: 'warn', ...oldFirmwareWords(w50({ fb: old.fb.toFixed(2), minimum: old.minimumFb.toFixed(2) })) };
  return null;
}

/**
 * At rest: what the board still owes comes before the last message, and no older message speaks for it (MW-5). In a job
 * too, until the job itself has commanded that output (the session's jobCommanded.ts, MW-6).
 */
function idleNotice(s: Snapshot): string | null {
  return s.outputsMayBeOn ?? (s.notices.motion?.outputsPending ? null : lastNotice(s));
}

/** "Resumed" is for the moment the hold is let go. At rest, or at the next stop, it is over (bench 201, P1-4). */
function lastNotice(s: Snapshot): string | null {
  const motion = s.notices.motion;
  const resuming = s.live.machineClass === 'held' && (s.job?.phase === 'running' || s.motion?.held === false);
  if (motion?.kind === 'resumed' && !resuming) return null;
  // Where Z is now is the news: the job card says that the job stopped.
  return liftResult(s) ?? motion?.text ?? null;
}

function stoppingText(s: Snapshot): string {
  return s.lift?.outcome === 'lifting' ? SAFE_Z_TEXT.lifting : 'Clearing the queue, then spindle and coolant off.';
}

/**
 * At rest between two moves, or before the card of a stop comes, a job still owns the machine: never "Machine idle"
 * (bench 201, 2026-12-31: 0.3 s of it before a program stop's card).
 */
const JOB_REST: Readonly<Record<string, Pick<StripStatus, 'title' | 'tone'>>> = {
  running: { title: 'Running', tone: 'run' }, draining: { title: 'Running', tone: 'run' },
  ending: { title: 'Running', tone: 'run' }, resuming: { title: 'Running', tone: 'run' },
  outputsOff: { title: 'Tool change', tone: 'live' }, toolChange: { title: 'Tool change', tone: 'live' },
};

/** At rest: a job held here (as before its first line), or at a breakpoint, is paused, not idle. */
function restStatus(s: Snapshot, base: Base): Pick<StripStatus, 'title' | 'tone' | 'text'> {
  if (s.job?.phase === 'paused' || s.job?.phase === 'breakpoint') return { title: base.spindleOn ? STOP_TEXT.pausedSpindleOn : STOP_TEXT.paused, tone: 'hold', text: s.outputsMayBeOn ?? null };
  return { ...(JOB_REST[s.job?.phase ?? ''] ?? { title: 'Machine idle', tone: 'live' }), text: idleNotice(s) ?? spindleNote(s, base) };
}

function idleStatus(view: LiveView, s: Snapshot, base: Base): StripStatus {
  const o = s.overlays;
  // A custom build the user trusted on this board (SAFETY H87): the banner stays whatever else the strip says (W48).
  const trusted = s.classification?.approvalSource === 'trusted';
  if (trusted && o.includes('NEEDS_REVIEW')) return { ...base, title: 'Connected · settings to review', tone: 'live', pill: { text: w48(), tone: 'warn' }, text: 'The board’s settings differ from this computer’s reference.' };
  if (o.includes('NEEDS_REVIEW')) return { ...base, title: 'Connected · read only', tone: 'live', pill: { text: 'Needs review', tone: 'warn' }, text: 'The board’s settings differ from this computer’s reference.' };
  // The real reason, never a generic "Phase 1" line (owner's bench 2026-11-09: a board left on RTS/CTS flow control),
  // in words that fit beside the pill (owner 2026-11-18, picture 149); the Position card has the rest.
  if (o.includes('READ_ONLY')) return { ...base, title: 'Connected · read only', tone: 'live', pill: readOnlyStripPill(s, readOnlyStrip(s, readOnlyReleases(view))), text: readOnlyStrip(s, readOnlyReleases(view)) };
  // The board can report idle between the clearance, traverse and final Z moves.
  const action = s.motion?.op === 'goToZero' && !s.motion.stopping;
  const status = action ? { title: 'Go to zero', tone: 'run' as const, text: null } : restStatus(s, base);
  // A custom build the user trusted on this board (SAFETY H87): a persistent banner while it is in use (W48).
  if (trusted) return { ...base, ...status, pill: { text: w48(), tone: 'warn' }, text: status.text ?? 'This board runs custom firmware you trusted on it. It is not a signed build.' };
  // Phase 2: the last motion result in plain words ("Stopped: queue cleared, spindle and coolant off"), from polled state.
  return { ...base, ...status, pill: null };
}

/** Return the first matching state. Link warnings take precedence even when motion is also reported. */
export function connectedStatus(view: LiveView, s: Snapshot, base: Base): StripStatus {
  const status = linkStatus(s, base, view)
    ?? motionStatus(s, base, !!view.lostHere)
    ?? updateStatus(view, base)
    ?? idleStatus(view, s, base);
  // Job Pause has no separate notice code. Match its registered constant exactly.
  return status.text === STOP_TEXT.pauseNoAnswer || showsOutputsPending(s, status) ? { ...status, stopPriority: true } : status;
}

/** The words while the board still owes an M5 or M9. */
function outputsPendingText(s: Snapshot): string | null {
  return s.outputsMayBeOn ?? null;
}

/** The strip shows those words. */
function showsOutputsPending(s: Snapshot, status: StripStatus): boolean {
  const text = outputsPendingText(s);
  return text !== null && status.text === text;
}

function faultText(s: Snapshot): string {
  return s.fault?.cause === 'unexpectedResponse' ? UNEXPECTED_REPLY : s.fault?.detail ?? 'The session stopped trusting the link.';
}
