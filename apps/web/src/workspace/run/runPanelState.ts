import { motorHelp, zeroRemedy } from './motorHelp.ts';
import { stockWarning } from '../views/placementCut.ts';
import { plannedJob } from '../zeroAdoption.ts';
import { displayLimit } from './travelDisplay.ts';
import { blockedZero } from '../blockedZero.ts';
import { boardZeroCheck } from '../boardZeroCheck.ts';
import { zeroedHere } from '../cutZero.ts';
import { librarySyncActions, librarySyncView } from '../cloud/librarySync.ts';
import { machineStore } from '../libraryStores.ts';
import { probeControlReason, probeSnapshotOf } from '../operationState.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { startFingerprint, useKnownZero } from './startConfirmation.ts';
import { fileKey } from '../../preview/gcodeList.ts';
import { currentBlock } from '../ControlBlockCard.tsx';
import type { Asking } from '../homing.ts';
import { jobUi, loadPlan, type JobSnapshot } from '../jobUi.ts';
import { readyModel, type ReadyInput, type TravelAsk } from './readyModel.ts';
import type { PreviewParts } from '../../preview/PreviewPanel.tsx';
import { advisorSummary } from '../advisorState.ts';
import { settingsOf } from '../boardFacts.ts';
import { activeJob } from '../jobModel.ts';
import { closingPreviews, pendingUnloads } from '../fileBridge.ts';
import type { WorkspaceModel } from '../model.ts';
import { homingView } from '../motion.ts';
import { pressWait, startReads, startWait } from '../pressWait.ts';
import type { GuardTick } from '../pressGuard.ts';
import { setUpWithoutSwitches } from '../setupHoming.ts';
import { toolIn } from './toolIn.ts';
import { travelHelp, type TravelHelp } from './travelHelp.ts';
import { systemAtLine } from './lineSystem.ts';
import { zeroLead } from './zeroLead.ts';
import { zeroTooHigh } from './zeroTooHigh.ts';
import { missingCutter } from '../views/check/verdict.ts';
import { runTools } from './reviewedRun.ts';
import { mismatchSummary, toolMismatches } from '../toolMismatch.ts';

import { machineInput } from '../advisorState.ts';
import { selectedMachine } from '../library.ts';
import { uiLevel } from '../jobWorkflow.ts';
import { spindleSpeeds, zeroComparison } from './readyFacts.ts';
import { zeroDistance } from './zeroNote.ts';
import { zeroAgain } from '../zeroAgain.ts';
import { fileSpeedRanges } from './boardSpeed.ts';

function speedRange(session: Session): string {
  const bound = activeJob.value?.machine;
  const dial = bound && selectedMachine.value?.id === bound.id ? machineInput.value.machine?.spindle.dial : null;
  return spindleSpeeds(session.job?.report?.speeds ?? [], session.result?.facts?.toolRuns ?? [], dial ?? [], fileSpeedRanges(session.view));
}

/** The travel question Start asks, from the check's finding: C41 for a move past travel (axis not homed), else C40. */
function travelAskOf({ view, job, s, result }: Session, help: (axis: string) => TravelHelp, zero: ReturnType<typeof position>['zero']): TravelAsk | null {
  const f = job?.report?.travel?.confirm ?? null;
  if (f === null) return null;
  if (f.kind === 'outside' && f.past !== undefined && f.line !== null) {
    const p = f.past;
    const cure = help(p.axis);
    const lead = zero === null ? {} : zeroLead(s, result?.cutSystems, { zero, homeable: cure.homeable });
    return { kind: 'past', axis: p.axis, line: f.line, reach: p.reach, limit: displayLimit(p, view), unit: p.unit, more: p.more, text: f.text, ...cure, ...lead };
  }
  return { kind: 'unchecked', why: f.text, text: f.text };
}

/** `start`: the one question Start asks. `again`: the same, after the check at Start found another travel. */
type Modal = null | 'start' | 'again' | { readonly home: Asking } | { readonly refused: string };

function useSession(parts: PreviewParts, model: WorkspaceModel | null) {
  const { state } = parts;
  const result = state.status === 'ready' ? state.result : null;
  const view = model?.live.value ?? null;
  const ui = jobUi(view);
  const send = model?.actions.value?.job;
  const motion = model?.actions.value?.motion;
  const text = result?.text ?? null;
  const hash = result?.hash ?? null;
  const key = useMemo(() => (result === null || state.fileName === null ? null : fileKey(state.fileName, result.bytes, result.hash)), [result, state.fileName]);
  const [ticked, setTicked] = useState(false);
  const [modal, setModal] = useState<Modal>(null);
  // The start that was sent, with the travel finding it answered, until its check is over.
  const [sent, setSent] = useState<{ readonly travel: string | null } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [planTick, setPlanTick] = useState(0);
  const [starting, showStarting] = useState(false);
  // The button can be activated twice before Preact renders its disabled state.
  const startLock = useRef<JobSnapshot | null>(null);
  const setStarting = (value: boolean): void => {
    startLock.current = value ? ui.job : null;
    if (model) model.jobStarting.value = value;
    showStarting(value);
  };
  useLayoutEffect(() => () => { if (model) model.jobStarting.value = false; }, [model]);
  const job = ui.job;
  const s = ui.snapshot;
  const idle = s !== null && (s.base === 'IDLE_HOMED' || s.base === 'IDLE_UNHOMED');
  return { model, state, result, view, ui, send, motion, text, hash, key, ticked, setTicked, modal, setModal,
    sent, setSent, note, setNote, planTick, setPlanTick, starting, startLock, setStarting, job, s, idle };
}

type Session = ReturnType<typeof useSession>;

function jobEnded({ job, s }: Session): boolean {
  return job?.phase === 'done' || job?.phase === 'stopped' || job?.phase === 'failed' || s?.overlays.includes('LOST') === true;
}

// Closing a file is local even when the session cannot unload it. Retry a stale
// check only on a transition back to an eligible state, never on every snapshot.
function idleForFile({ ui, idle, s, starting }: Session) {
  return idle && ui.enabled && !starting && s !== null && !s.overlays.length && !s.motion && !s.rxm.busy;
}

function retryInterrupted(session: Session) {
  const { job } = session;
  return job?.phase === 'blocked' && job.retryCheck === true && idleForFile(session);
}

function useIdleUnload(session: Session) {
  const { model, send, state, job, s } = session;
  const eligible = idleForFile(session) && state.fileName === null && state.status !== 'loading' &&
    (job?.phase === 'ready' || job?.phase === 'blocked');
  useEffect(() => {
    if (!model) return;
    const pending = pendingUnloads.get(model);
    if (!pending) return;
    if (pending.epoch !== s?.epoch || pending.id !== job?.id || pending.hash !== job.hash ||
        state.fileName !== null || state.status === 'loading') {
      pendingUnloads.delete(model);
      return;
    }
    if (eligible) void send?.({ op: 'unload' }).catch(() => null);
  }, [model, eligible, s?.epoch, job?.id, job?.hash, job?.phase, state.fileName, state.status]);
}

// Survive a step or view change. A new preview, connection or completed
// review starts a new budget. Never spend it twice on the same interruption.
const retries = new WeakMap<WorkspaceModel, { result: Session['result']; epoch: number; id: number; count: number }>();

function takeRetry({ model, result, s, job }: Session): boolean {
  if (!model || !s || !job) return false;
  const last = retries.get(model);
  const same = last?.result === result && last.epoch === s.epoch;
  if (same && (last.id === job.id || last.count >= 3)) return false;
  retries.set(model, { result, epoch: s.epoch, id: job.id, count: same ? last.count + 1 : 1 });
  return true;
}

function resetCompleted({ model, s, job }: Session) {
  if (model && (!s || !job || job.phase === 'ready' || (job.phase === 'blocked' && !job.retryCheck))) retries.delete(model);
}

function useFileReview(session: Session) {
  const { model, result, job, s, ui, text, hash, state, send, setNote } = session;
  const retry = retryInterrupted(session);
  // G10 and its read-back can keep the idle base while loadJob still refuses work.
  const available = idleForFile(session);
  useEffect(() => {
    resetCompleted(session);
    if (!send || !available || text === null || state.fileName === null || ui.active) return;
    if (!result || closingPreviews.has(result) || job?.phase === 'loading') return;
    if (job?.hash === hash && !(retry && takeRetry(session))) return;
    void send({ op: 'load', name: state.fileName, text, c22: false }).then(setNote);
  }, [model, result, send, retry, job?.id, available, hash, state.fileName, job?.hash, job?.phase, ui.active, s?.epoch]);
}

function useSessionEffects(session: Session, fingerprint: string) {
  useIdleUnload(session);
  useFileReview(session);
  const { job, setTicked, starting, setStarting, setModal } = session;
  // A new file, or a new travel finding, starts with nothing confirmed (review S3: a new finding needs a new answer).
  const travelText = job?.report?.travel?.confirm?.text ?? null;
  // So does a new connection: the bit in the spindle (C42) is confirmed for one connection.
  useLayoutEffect(() => setTicked(false), [fingerprint, jobEnded(session), session.s?.epoch]);
  useLayoutEffect(() => {
    if (session.modal === 'start' || session.modal === 'again') setModal(null);
    // Also when a job begins: one from another tab would end under a question nobody asked again.
  }, [travelText, fingerprint, session.ui.active]);
  // After Start: a job that failed before streaming (startFailed in the session) is said in the modal.
  useEffect(() => {
    if (!starting) return;
    if (job === null) return setStarting(false);
    const previous = session.startLock.current;
    if (previous?.phase === job.phase && previous.startedAt === job.startedAt && previous.endedAt === job.endedAt) return;
    if (job.phase === 'failed' && job.startedAt === null && job.message !== null) {
      setStarting(false);
      setModal({ refused: job.message });
    } else setStarting(false);
  }, [starting, job?.phase, job?.startedAt, job?.endedAt, job?.message]);
}

function waitText({ s, idle, ui }: Session, block: ReturnType<typeof currentBlock>) {
  return s === null ? null : s.rxm.busy || s.reports.phase === 'seeding' || s.reports.phase === 'configuring' || s.reports.phase === 'pending' ? 'Setting up the connection…' : !idle && block === null ? (ui.active ? 'A job is running.' : 'Waiting for the machine to be idle.') : null;
}

function useFacts(session: Session, model: WorkspaceModel | null) {
  const { key, planTick, s, job, hash, view, motion, result } = session;
  const saved = useMemo(() => (key === null ? null : loadPlan(key)), [key, planTick]);
  const { board, cut, established, sp, zero } = boardZeroCheck(s, saved, result?.cutSystems);
  const mine = job !== null && job.hash === hash;
  const report = mine && job.phase !== 'loading' ? job.report : null;
  const hv = homingView(view, settingsOf(view));
  const canHome = hv.enabled && hv.configured.length > 0 && motion !== undefined;
  const canSetZero = hv.enabled && motion !== undefined;
  const help = (axis: string): TravelHelp => travelHelp(axis, { hv, canHome, s });
  const block = currentBlock(model);
  const wait = waitText(session, block) ?? probeControlReason(probeSnapshotOf(s), 'spindle');
  // The file's tools against the tool table (ToolMismatchNotes.ts publishes the note and owns its two actions).
  const mismatches = useMemo(() => toolMismatches(result?.fileTools ?? [], runTools.value), [result, runTools.value]);
  const firstMismatch = mismatches[0];
  return { board, cut, established, sp, zero, mine, report, hv, canHome, canSetZero, help, block, wait, mismatches, firstMismatch };
}

type Facts = ReturnType<typeof useFacts>;

function blockedCheck(report: NonNullable<Facts['report']>, { result, job }: Session): ReadyInput['check'] {
  const first = report.blocks[0];
  const past = report.travel?.block?.line;
  const several = result !== null && (result.cutSystems?.systems.length ?? 0) > 1;
  const system = several && past != null && first?.line === past ? systemAtLine(result, past) : null;
  return { system, atZero: blockedZero(job, result) !== null, state: 'blocked', line: first?.line ?? null, message: first?.message ?? 'The check stopped this file.', more: Math.max(0, report.counts.block - 1), lowerZero: zeroTooHigh(report) };
}

function canRecheck(session: Session) {
  return idleForFile(session) && session.send !== undefined;
}

function fileCheck(session: Session, { report, mine }: Facts): ReadyInput['check'] {
  const { job, state, result } = session;
  if (state.status === 'error') return { state: 'blocked', line: null, message: state.error ?? 'The file could not be checked', more: 0 };
  if (mine && job?.phase === 'blocked' && report === null) {
    return { state: 'blocked', line: null, recheck: canRecheck(session), message: job.message ?? 'The check stopped this file.', more: 0 };
  }
  return job === null || job.phase === 'loading' || report === null
      ? { state: state.fileName === null ? 'none' : 'checking' }
      : report.blocked
        ? blockedCheck(report, session)
        : { state: 'done', lines: result?.fileLines ?? job.total, toolChanges: report.toolChanges.length, seconds: report.seconds };
}

function position({ s, result }: Session, { zero, established }: Facts) {
  const several = zero.comparable === false;
  return {
    zero: s === null ? null : { state: zero.state === 'match' ? 'match' : zero.state === 'unknown' ? 'unknown' : 'differs', distance: zeroDistance(zero), comparison: zeroComparison(zero,uiLevel.value.value === 'advanced'), hasPlan: zero.source !== 'none', comparable: !several && (established || zero.source !== 'setup'), several, setHere: zeroedHere(s, result?.cutSystems) } as const,
    homed: s === null || s.live.home === undefined ? null : s.missingSwitchAxes?.length === 0,
    homedBy: s?.missingSwitchAxes?.length === 0 ? 'homing' : s?.notices.position?.by,
  };
}

/** What the board keeps from one job to the next. */
function boardHolds({ s, ui }: Session, { report, canHome, hv }: Facts) {
  const reasons = ui.active ? undefined : s?.positionCount.inhibitedReasons;
  // The file check can have found the same risk on every move. Show the first line of each distinct cause.
  const blocks = report?.blocks ?? [];
  const distinct = blocks.filter((b, i) => blocks.findIndex(first => first.rule === b.rule) === i);
  const line = distinct.find(b => b.rule === 'inhibited-axis')?.line;
  const prefix = line === undefined ? '' : `Line ${line.toLocaleString('en-US')}: `;
  const configured = canHome ? hv.configured : [];
  const modeBlock = reasons?.length ? {
    summary: prefix + motorHelp(reasons, configured),
    moreAboutModes: [...reasons.flatMap(r => [prefix + r.cause, r.until]), ...zeroRemedy(reasons, configured)],
    // A refused move cannot pass on its F. Defer downstream feed errors until the automatic recheck.
    findings: distinct.filter(b => b.rule !== 'inhibited-axis' &&
      !(b.rule === 'feed-not-set' && line !== undefined && b.line > line)),
  } : null;
  return { modes: s?.boardModes.text ?? null, overrides: s?.overrides?.standing, modeBlock };
}

function checklist(session: Session, facts: Facts) {
  const { ui, state } = session;
  const { block, wait, canHome, canSetZero, report, help, firstMismatch, mismatches } = facts;
  const where = position(session, facts);
  const input: ReadyInput = {
    connected: ui.connected,
    jobsOn: ui.enabled,
    block,
    wait,
    fileName: state.fileName,
    check: fileCheck(session, facts),
    stockWarning: state.status === 'ready' ? stockWarning(plannedJob(activeJob.value)) : null,
    ...where,
    zeroAgain: zeroAgain(ui, session.result)?.text ?? null,
    canHome,
    noSwitches: setUpWithoutSwitches(),
    canSetZero,
    // A move past travel while the board's work zero is not the plan's: the zero is the likely cause, so the modal
    // leads with setting it (owner, 2026-11-09), Start anyway comes after (zeroLead.ts).
    travel: report === null ? null : (travelAskOf(session, help, where.zero) ?? { kind: 'fits' }),
    ...boardHolds(session, facts),
    feeds: advisorSummary.value,
    unknownTool: session.result && missingCutter(session.result),
    toolSequence: session.result?.facts?.toolRuns.flatMap(r => r.tool === null ? [] : [r.tool]) ?? [],
    spindle: report === null ? null : { starts: report.startsSpindle, speeds: speedRange(session) },
    toolMismatch: firstMismatch === undefined ? null : { number: firstMismatch.number, summary: mismatchSummary(mismatches) ?? '' },
    toolIn: toolIn({ report, s: session.s, tools: runTools.value, mismatches }),
  };
  return readyModel(input);
}

function syncNote() {
  const sync = librarySyncView.value;
  const unsynced = sync.unavailable || (sync.mode === 'account' && sync.readFailed);
  return unsynced ? 'Account sync is unavailable.' : null;
}

/** Whether a machine is there that takes jobs. */
function liveMachine({ send, ui }: Session): boolean {
  return send !== undefined && ui.connected && ui.enabled;
}

/** `clear`: nothing but the tick can still be missing. `startTick` tells Start's guard whether the tick alone turned it on. */
function tickGate(clear: boolean, asked: boolean, ticked: boolean): { readonly mayStart: boolean; readonly startTick: GuardTick } {
  if (!clear || !asked) return { mayStart: clear, startTick: undefined };
  return { mayStart: ticked, startTick: ticked ? 'set' : 'missing' };
}

export function useRunPanelState(parts: PreviewParts, model: WorkspaceModel | null) {
  const session = useSession(parts, model);
  // Refresh in the background on review entry. Start and Stop never await I/O.
  useEffect(() => {
    if (!session.ui.active && session.key !== null) librarySyncActions.refresh();
  }, [session.key, session.ui.active]);
  const facts = useFacts(session, model);
  const ready = checklist(session, facts);
  const tools = runTools.value;
  const bound = activeJob.value?.machine;
  const profile = bound && machineStore.value.value.find(m => m.id === bound.id);
  const confirmed = useKnownZero({ board: facts.board, each: facts.cut.each, zero: facts.zero }, startReads(session.s) === 'read');
  const fingerprint = startFingerprint({ ...confirmed, profile, file: session.key, job: plannedJob(activeJob.value), tools, report: facts.report, tick: ready.tick });
  useSessionEffects(session, fingerprint);
  const { ticked, modal } = session;
  const { report, zero } = facts;
  const startsSpindle = report?.startsSpindle === true;
  const zeroDone = zero.state === 'match' || (zero.state === 'differs' && ticked);
  const pressWaits = pressWait(session.s);
  const startWaits = startWait(session.s);
  const { mayStart, startTick } = tickGate(liveMachine(session) && startWaits === null && !ready.blocked, ready.tick.length > 0, ticked);
  // A Start that waits for the screen lock (startJob.ts) ends when this no longer holds, so never past an unread board.
  const eligible = mayStart && modal === null;
  const canStart = !session.starting && eligible;
  const note = session.note ?? syncNote();
  return { ...session, ...facts, note, tools, machine: bound ?? null, model, ready, startsSpindle, zeroDone, fingerprint, startTick, mayStart, eligible, canStart, pressWaits, startWaits };
}

export type PanelState = ReturnType<typeof useRunPanelState>;
