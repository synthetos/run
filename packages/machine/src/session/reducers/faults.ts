import {
  BYTE,
  type Dialect
} from '@synthetos/protocol';
import { allowed, type Decision } from '@synthetos/safety';
import { isReadAllowed } from '@synthetos/schema';
import { forgetBoardModes } from '../boardModes.ts';
import { ackStage, clearStopNotice, stopRemedy } from '../stopNotice.ts';
import { fullStopAfter, stopGoesOn, stopLeftOpen } from '../faultStop.ts';
import { forgetHomed } from '../homedAxes.ts';
import { noteOffMissed, OUTPUTS_MAY_BE_ON, oweOff } from '../outputsDropped.ts';
import { faultAcknowledged } from '../positionCount.ts';
import {
  type FaultCause,
  type FaultKind
} from '../types.ts';
import { clearQueue, endPresses, offsAfterFault } from './dropQueue.ts';
import type { ReducerDeps } from './deps.ts';
import { secondTryAfterFault } from './secondTry.ts';
import type { Tx } from './transaction.ts';

/** Pure transition handlers: only the local transaction changes; all I/O remains ordered effects. */
export function onAckFault(t: Tx, matrix: Decision, deps: ReducerDeps): void {
  const { dialectOf, deny, VERIFY_TOKENS } = deps;
  const dialect = dialectOf(t.s);
  const stage = ackStage(t.s);
  if (stage === 'stop') {
    t.decide('ackFault', deny('Stop not confirmed.', stopRemedy(t.s), 'SAFETY §4.4'));
    return;
  }
  if (stage === 'closing') {
    t.decide('ackFault', deny('Another move is still running.', 'Wait for it to finish, or use Pause or Stop job.', 'SAFETY §3 FAULT exits'));
    return;
  }
  if (stage === 'verify') {
    t.decide('ackFault', deny('The fault is already being verified.', 'Wait for the verification to finish.', 'SAFETY §3 FAULT exits'));
    return;
  }
  if (dialect === null || !VERIFY_TOKENS.every((tok) => isReadAllowed(dialect.id, tok, t.s.identity?.fb))) {
    t.decide(
      'ackFault',
      deny(
        'This board is not classified, so the session cannot verify that it has stopped and emptied its planner.',
        'Check the machine is stopped, then disconnect and connect again.',
        'SAFETY §3 FAULT exits (ackFault cannot complete while hold ≠ 0 or the planner is not empty)',
      ),
    );
    return;
  }
  const { ackFaultRefused: _dropped, ...notices } = t.s.notices;
  t.set({ ackVerify: { round: 0 }, notices, queue: [...VERIFY_TOKENS.map((token) => ({ token, purpose: 'verify' as const })), ...t.s.queue] });
  t.decide('ackFault', matrix);
}

export function onVerifyAnswer(t: Tx, message: { token: string; value: number | undefined; }, deps: ReducerDeps): void {
  const { token, value } = message;
  const { refuseAck, dialectOf, startProbe } = deps;
  const verify = t.s.ackVerify;
  if (verify === null) return;
  const next = { ...verify, [token]: value };
  if (value === undefined) {
    refuseAck(t, `the ${token} read gave no value`);
    return;
  }
  t.set({ ackVerify: next });
  if (next.hold === undefined || next.qr === undefined) return;
  const dialect = dialectOf(t.s) as Dialect;
  if (next.hold !== 0 || next.qr !== dialect.limits.plannerBlocks) {
    const held = dialect.hold[next.hold] === 'HOLD' && next.qr !== dialect.limits.plannerBlocks;
    refuseAck(t, `hold is ${next.hold} and the planner has ${next.qr} of ${dialect.limits.plannerBlocks} buffers free: the board ${held ? 'is paused with moves waiting' : 'has not stopped'}`);
    return;
  }
  if (next.round === 0) {
    t.set({ ackVerify: { round: 1 } });
    t.arm('verify', t.config.timings.verifyIntervalMs);
    return;
  }
  // A Stop can start between the two polls. Never discard its closing lines.
  if (t.s.motion !== null || t.s.job?.stopping) {
    refuseAck(t, 'Another move is still running.');
    return;
  }
  // Verified twice: the fault is acknowledged. Identify the board again from `{sr:null}`; the position is not trusted.
  clearQueue(t, deps);
  clearStopNotice(t);
  const cause = t.s.fault?.cause;
  t.set({ fault: null, ackVerify: null, base: 'IDENTIFYING' });
  t.removeOverlay('FAULT');
  t.removeOverlay('READ_ONLY');
  t.removeOverlay('ORPHANED_MOTION');
  t.requireOwnPositionCheck();
  faultAcknowledged(t, cause);
  startProbe(t, 0, undefined);
}

export function refuseAck(t: Tx, why: string, _deps: ReducerDeps): void {
  t.emit({ kind: 'log', text: why });
  t.cancel('verify');
  t.set({ ackVerify: null, queue: t.s.queue.filter((q) => q.purpose !== 'verify'), notices: { ...t.s.notices, ackFaultRefused: why } });
}

// --- FAULT ------------------------------------------------------------------
export function enterFault(t: Tx, message: { cause: FaultCause; kind: FaultKind; detail: string; at: number; }, deps: ReducerDeps): void {
  const { cause, kind, detail, at } = message;
  const { interruptSettingWrite, features, failReports, matrixSnapshot, writeFeedhold } = deps;
  interruptSettingWrite(t, 'a fault latched');
  features.abandonLoad?.(t, at, 'a fault latched');
  forgetBoardModes(t); // N5: what a FAULT (or a reset) left is not known until read again
  forgetHomed(t); // S1: a reset behind the FAULT may have unhomed the board
  if (t.s.reports.phase === 'seeding' || t.s.reports.phase === 'configuring' || t.s.reports.phase === 'pending') failReports(t, 'a fault latched');
  const first = t.s.fault === null;
  if (first) t.set({ fault: { cause, kind, detail, at } });
  // A stop sequence of this session is what failed, or the board reset: no new stop is started for the job.
  // An `er` during a job comes with a controller alarm on edge-next, which has already flushed and turned the
  // outputs off (SAFETY §3 effect 3): no flush sequence is sent into an alarm.
  const jobStopUsable = faultStopUsable(t, cause);
  if (t.s.rxm.step !== null) t.set({ rxm: { ...t.s.rxm, step: null, footerExpect: null, detail: 'a fault latched' } });
  const wasMoving = (t.s.motion !== null && t.s.motion.phase !== 'held') || t.s.base === 'RUNNING';
  const moving = faultMotion(t, wasMoving, deps);
  const offs = offsAfterFault(t.s, cause, moving || features.jobActive?.(t.s) === true);
  const keepStopping = stopKept(t, cause, deps);
  endPresses(t, at);
  sayStopLeftOpen(t, cause, at);
  abandonFaultedMotion(t, cause, deps);
  features.abandonProbe?.(t, 'fault', at);
  t.addOverlay('FAULT');
  t.cancel('verify');
  // Stop feeding (SAFETY §3 FAULT entry effect 1). Lines already written may still be answered.
  t.set({ queue: offs, ackVerify: null });
  // Effect 2: the machine was moving, so hold it.
  const held = moving && allowed(matrixSnapshot(t.s), 'feedhold', t.config.release).allowed;
  if (held) writeFeedhold(t);
  // Effects 3 and 4 for a job (Phase 3): end it with the flush sequence, at once or after the grace period.
  features.onJobFault?.(t, kind, detail, at, jobStopUsable);
  secondTryAfterFault(t, { cause, first, held }, deps);
  keepStopping(at); // last: a second try may empty the queue
}

export function writeFeedhold(t: Tx, deps: ReducerDeps): void {
  const { dialectOf } = deps;
  const byte = dialectOf(t.s)?.realtime.feedhold.byte ?? BYTE.FEEDHOLD;
  t.set({ sent: { ...t.s.sent, realtime: t.s.sent.realtime + 1 } });
  t.emit({ kind: 'writeRealtime', epoch: t.s.epoch, name: 'feedhold', byte });
}

export function bindFaults(deps: ReducerDeps): Pick<ReducerDeps, 'onAckFault' | 'onVerifyAnswer' | 'refuseAck' | 'enterFault' | 'writeFeedhold'> {
  return {
    onAckFault: (t, matrix) => onAckFault(t, matrix, deps),
    onVerifyAnswer: (t, token, value) => onVerifyAnswer(t, { token: token, value: value }, deps),
    refuseAck: (t, why) => refuseAck(t, why, deps),
    enterFault: (...args: Parameters<ReducerDeps['enterFault']>) => enterFault(args[0], { cause: args[1], kind: args[2], detail: args[3], at: args[4] }, deps),
    writeFeedhold: (t) => writeFeedhold(t, deps),
  };
}

function faultStopUsable(t: Tx, cause: FaultCause): boolean {
  return t.s.motion?.reason !== 'stopJob' && t.s.job?.stopping !== true && fullStopAfter(cause);
}

/** Read before the FAULT ends the stop that runs: what starts it again under the FAULT (faultStop.ts), if it may go on. */
function stopKept(t: Tx, cause: FaultCause, { features }: ReducerDeps): (at: number) => void {
  const stopping = t.s.job?.stopping === true;
  if (!stopGoesOn(t.s, cause)) return () => {};
  return (at) => {
    // The job says at its end how the stop went.
    if (features.onMotionStop?.(t, { intent: 'stopJob' }, at) && stopping) features.patchJob?.(t, { stopping: true });
  };
}

function sayStopLeftOpen(t: Tx, cause: FaultCause, at: number): void {
  if (!stopLeftOpen(t.s, cause)) return;
  const { motion, writing, queue, expected } = t.s;
  // Before its closing lines neither was sent. Among them, the one already answered is not owed.
  if (motion?.phase === 'finish') noteOffMissed(t, [...(writing ? [writing] : []), ...queue, ...expected]);
  else oweOff(t);
  t.set({ notices: { ...t.s.notices, adviseEstop: true, motion: { kind: 'failed', text: OUTPUTS_MAY_BE_ON, at, outputsPending: true } } });
}

function faultMotion(t: Tx, wasMoving: boolean, deps: ReducerDeps): boolean {
  const { MOTION_CLASSES } = deps;
  const live = t.s.live;
  return wasMoving || (live.vel !== undefined && live.vel !== 0) || (live.machineClass !== undefined && MOTION_CLASSES.has(live.machineClass));
}

function abandonFaultedMotion(t: Tx, cause: FaultCause, deps: ReducerDeps): void {
  // The timeout already discarded its motion context. Other faults abandon
  // it here. Never release the gate for a new stop started by onJobFault.
  const abandonedStop = t.s.motion?.reason === 'stopJob' || cause === 'stopNotConfirmed';
  deps.features.abandonMotion?.(t);
  if (abandonedStop && t.s.job?.stopping) t.set({ job: { ...t.s.job, stopping: false } });
}
