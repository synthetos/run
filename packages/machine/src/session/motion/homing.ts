import { checkAgain } from '../changeReceipt.ts';
import { settleCutJob } from '../cutJob.ts';
import { retireAlarmNotices } from '../limitHit.ts';
import { mapStat } from '@synthetos/protocol';
import { OVERLAYS, type Decision } from '@synthetos/safety';
import { homingAxes } from '@synthetos/schema';
import { allSwitchHomed, homeRecordKey, homReads, noteHomed, rotaryAvailable } from '../homedAxes.ts';
import { stepsCounted, unsureMotors } from '../inhibitedAxes.ts';
import {
  homeLine,
  setPositionLine
} from '../motionLines.ts';
import { homedBySwitch, settleCount } from '../positionCount.ts';
import { sessionSettings } from '../settingWrite.ts';
import type { FollowUp, JogAxis, SessionIntent, SessionState } from '../types.ts';
import { forgetWorkZeros } from '../workZeros.ts';
import { type MotionTx, type PollContext } from './contract.ts';
import { changeNotice, clearMotionNotice, newCtx, queueLine, readBack, requestPoll, setMotion, startChange } from './effects.ts';
import { ALARMED, ALLOWED, LETTER, MOTION_LIMITS, SETTLE_BASES } from './limits.ts';
import { atRestPolled, axisNames, deny, dialect, idleBase, machineClass, motionCapable, motionLinesSettled, precondition, validAxisList } from './model.ts';

export function onHome(t: MotionTx, request: Extract<SessionIntent, { readonly intent: 'home' }>, s: SessionState): Decision {
  const pre = precondition(s);
  if (pre !== undefined) return pre;
  // Defence in depth: the matrix allows home only in these bases (HOMING always has a motion, refused above), and a
  // board that is not motion-capable carries READ_ONLY, which the matrix denies.
  /* c8 ignore start */
  if (!motionCapable(s, t.config)) return deny('This board is not approved for motion in this session.', 'Use an approved firmware build.');
  if (s.base !== 'IDLE_UNHOMED' && s.base !== 'IDLE_HOMED' && s.base !== 'CONNECTED_UNKNOWN') return deny('Homing starts only while the machine is idle.', 'Wait until the machine is idle.');
  /* c8 ignore stop */
  if (!validAxisList(request.axes)) return deny('Home names one or more of X, Y, Z and A.', 'Choose an axis.');
  const config = homingAxes(sessionSettings(dialect(s).id, s.values));
  const missing = request.axes.filter((a) => !config[a].configured);
  if (missing.length > 0) {
    const why = missing.map((a) => `${LETTER[a]}: ${config[a].reason as string}`).join('; ');
    return deny(`Homing is not configured for ${axisNames(missing)} (${why}).`, 'Configure the homing switch and search speed in the Board view, or set the machine position here (G28.3) on a machine without switches.');
  }
  if (request.axes.includes('a') && !rotaryAvailable(s)) return deny('Choose a machine on the Job page first.', 'Choose an axis.');
  if (missesSearch(s, request.axes)) return unverified();
  const { hom: _old, ...values } = s.values;
  t.set({ values });
  t.set({ motion: { ...newCtx(s, 'home'), phase: 'homing', axes: [...request.axes], seen: false }, base: 'HOMING' });
  clearMotionNotice(t);
  queueLine(t, homeLine(request.axes.map((a) => LETTER[a])), 'home');
  requestPoll(t);
  t.arm('motion', MOTION_LIMITS.homingCheckMs);
  return ALLOWED;
}

export function onSetMachinePosition(t: MotionTx, request: Extract<SessionIntent, { readonly intent: 'setMachinePosition' }>, s: SessionState): Decision {
  const pre = precondition(s);
  if (pre !== undefined) return pre;
  /* c8 ignore next -- defence in depth, as for home */
  if (!motionCapable(s, t.config)) return deny('This board is not approved for motion in this session.', 'Use an approved firmware build.');
  if (!validAxisList(request.axes)) return deny('Set machine position names one or more of X, Y, Z and A.', 'Choose an axis.');
  // It moves nothing, and for an A that blocks every motion it is the only way out (inhibitedAxes.ts).
  if (request.axes.includes('a') && !rotaryAvailable(s) && !unsureMotors(s).includes('a')) return deny('Choose a machine on the Job page first.', 'Choose an axis.');
  if (missesSearch(s, request.axes)) return unverified();
  return startChange(t, 'setPosition', setPositionLine(request.axes.map((a) => LETTER[a])), 'setMachinePosition', request.axes);
}

function missesSearch(s: SessionState, axes: readonly JogAxis[]): boolean {
  return s.live.interruptedHome?.some(a => !axes.includes(a)) === true;
}

function unverified(): Decision {
  return deny('Position not verified.', 'The machine is not homed: home again before relying on positions.');
}

export function onPositionVerify(t: MotionTx, s: SessionState, forRestore: boolean): Decision {
  if (s.live.interruptedHome || s.live.interruptedJob) return unverified();
  // A board that restarted counts from 0 again: then the answer is no reason to trust the position. Without motion
  // nothing is trusted by it, and nothing else could end the question.
  if (motionCapable(s, t.config) && s.positionCount.check !== undefined) {
    if (!forRestore) return unverified();
    // Without the overlay, and not idle: settings can be written, nothing jogs or starts, and the question is asked
    // again once the restore is over (restoreEnded).
    t.set({ overlays: s.overlays.filter((o) => o !== 'UNKNOWN') });
    return ALLOWED;
  }
  // positionVerify (the reducer passes nothing else here). The user has checked the machine: UNKNOWN clears.
  // Without motion (a read-only release or board) the base stays CONNECTED_UNKNOWN; nothing moves either way.
  const overlays = s.overlays.filter((o) => o !== 'UNKNOWN');
  const cls = machineClass(s);
  const checked = cls !== undefined && ALARMED.has(cls) ? 'ALARM' : idleBase(s);
  if (checked !== 'ALARM') retireAlarmNotices(t);
  t.set({ overlays, base: motionCapable(s, t.config) && overlays.length === 0 ? checked : s.base });
  // After an update the answer is about the restart, not about an earlier session: its marker stays (SAFETY §4.6).
  if (s.notices.previousLiveSession) t.set({ notices: { ...t.s.notices, positionSettled: true } });
  return ALLOWED;
}

function recordHomeFailure(t: MotionTx, at: number): boolean {
  const s = t.s;
  const axes = s.motion?.axes;
  if (!axes) return false;
  // Stop can take over while the last home read is in flight. It already
  // quarantined the axes and still needs its motion context to verify rest.
  if (!SETTLE_BASES.has(s.base)) return true;
  if (s.motion?.refusal || !axes.every(a => homReads(s)[a] === 1)) {
    const { position: _old, ...notices } = s.notices;
    const failure = { kind: 'failed', text: s.motion?.refusal ?? 'Homing failed. Check the home switches and their wiring.', at } as const;
    t.set({ motion: null, live: { ...s.live, interruptedHome: axes, home: 0 },
      overlays: OVERLAYS.filter(o => o === 'UNKNOWN' || s.overlays.includes(o)), notices: { ...notices, homedAxes: [], motion: failure, change: failure } });
    t.set({ base: 'CONNECTED_UNKNOWN' });
    return true;
  }
  return false;
}

/**
 * A manual position can resolve a position check. Only completed switch searches establish homing.
 */
export function onPositionRead(t: MotionTx, then: Exclude<FollowUp, 'typedCheck' | 'lift'>, at: number): void {
  const s = t.s;
  if (then === 'homed' && recordHomeFailure(t, at)) return;
  if (then === 'homed' && s.motion?.axes) {
    noteHomed(t, s.motion.axes);
    stepsCounted(t, s.motion.axes);
    homedBySwitch(t, s.motion.axes);
    forgetWorkZeros(t, s.motion.axes);
  }
  const homed = verifiedHome(t, then, at);
  if (homed && s.overlays.includes('UNKNOWN')) t.set({ overlays: s.overlays.filter((o) => o !== 'UNKNOWN') });
  if (homed) {
    settleCutJob(t);
    settleCount(t);
  }
  // Distinguish a manual origin from a switch homing even if both report home 1.
  if (homed) t.set({ notices: { ...t.s.notices, positionSettled: true, position: { by: then === 'homed' ? 'homing' : 'hand', at } } });
  if (then === 'homed') finishSearch(t, at);
  // Nothing else of ours runs and the base is idle-class (an alarm meanwhile has moved it to ALARM): follow the homing state.
  if (t.s.motion !== null || !SETTLE_BASES.has(t.s.base)) return;
  t.set({ base: settledBase(t.s) });
  if (then === 'homed') checkHomed(t);
}

/** The travel of an open file was judged with this axis not homed (travelCheck.ts). An unknown position comes first. */
function checkHomed(t: MotionTx): void {
  if (t.s.base !== 'CONNECTED_UNKNOWN') checkAgain(t);
}

function settledBase(s: SessionState): SessionState['base'] {
  return s.overlays.length === 0 && s.positionCount.check === undefined ? idleBase(s) : 'CONNECTED_UNKNOWN';
}

// A read of the stranded coordinate, even a complete one, cannot re-establish
// position. Require a new home or G28.3 and the affected hom bits read back.
function verifiedHome(t: MotionTx, then: FollowUp, at: number): boolean {
  const { interruptedHome, ...live } = t.s.live;
  const bits = homReads(t.s);
  // 450.07 can confirm a manual origin per axis with global home still zero.
  // Do not synthesize a switch homing or change the board’s global bit.
  if (then === 'positionSet' && t.s.notices.change?.kind !== 'done') return false;
  if (interruptedHome) {
    if (!interruptedHome.every(a => bits[a] === 1)) return false;
    // Fault acknowledgement identifies again on this connection. Do not replay
    // the resolved entry from Connect, or discard another board's obligation.
    const interruptedHomes = new Map(t.s.interruptedHomes);
    interruptedHomes.delete(homeRecordKey(t.s.identity));
    t.set({ live, interruptedHomes, notices: { ...t.s.notices, recoveredSearch: { at } } });
    if (!t.s.notices.positionCheckRequired) return true;
  }
  return then === 'positionSet' ? ['x', 'y', 'z'].every(axis => bits[axis] === 1) : allSwitchHomed(t.s);
}

/** A pushed status report during homing: a resting or alarmed state asks for confirming polls (pushed stat is never proof). */
export function onMotionReport(t: MotionTx, sr: Readonly<Record<string, unknown>>, _at: number): void {
  const ctx = t.s.motion;
  if (ctx === null || ctx.phase !== 'homing' || !('stat' in sr) || t.s.dialect === null) return;
  const cls = machineClass(t.s);
  if (cls === 'homing') setMotion(t, { seen: true });
  else requestPoll(t);
}

export function pollHoming(t: MotionTx, { ctx, s, p, confirm }: PollContext): void {
  const resting = atRestPolled(s, p) && motionLinesSettled(s);
  const cls = mapStat(dialect(s), p.stat);
  const seen = ctx.seen === true || cls === 'homing' || p.vel !== 0;
  const confirmed = confirm(resting);
  // Done after two polled reads at rest, once the cycle was seen running (or three in a row: it ended unseen).
  if (confirmed < MOTION_LIMITS.confirmations || (!seen && confirmed < MOTION_LIMITS.confirmations + 1)) {
    setMotion(t, { confirmed, seen });
    if (confirmed > 0) requestPoll(t);
    return;
  }
  setMotion(t, { phase: 'readback', confirmed: 0, seen });
  t.cancel('motion');
  readBack(t, ['hom', 'pos', 'ofs', 'home'], 'homed');
  return;
}

// recordHomeFailure already checked each requested axis. Overall trust
// may still be incomplete when this particular search succeeded.
function finishSearch(t: MotionTx, at: number): void {
  // Pair units and bounds with the first quiet endpoint read after a switch search.
  const axesToRead = t.s.motion?.axes;
  if (axesToRead) t.set({ live: { ...t.s.live, jogRead: { axes: axesToRead, pending: true } } });
  const ctx = t.s.motion;
  if (ctx?.op === 'home' && ctx.phase === 'readback') {
    const axes = axisNames(ctx.axes as readonly JogAxis[]);
    t.set({ motion: null });
    changeNotice(t, 'done', `Homed ${axes}. Machine position is set from the switches.`, at);
  }
}
