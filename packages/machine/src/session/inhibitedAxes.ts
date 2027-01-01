/**
 * The one rule about inhibited axes that every motion asks first (bench 2027-01-01, IN-1; the facts are those of
 * packages/safety axisModeFacts.ts, which the Board page shows).
 *
 * While an axis is inhibited (`am=2`) the firmware takes its step target as 0 on every segment, whatever moves
 * (450.07 to 450.09 kinematics.c:59). So with the axis away from 0 the next move of any axis drives its motor to step 0
 * at once, and after the mode was changed the next move drives it out to the position again. The board reports the
 * mode and the position, never that the step count is another one: Run has to remember that the axis was inhibited.
 *
 * What puts the step counts right, without moving a motor: G28.3 (cm_coords.c _exec_absolute_origin), and a homing
 * cycle, before each of its own moves (cycle_homing.c _homing_axis_move, by cm_queue_flush). Both count every motor
 * again by the modes in force then, so neither helps an axis that is still inhibited once its mode is changed. A
 * restarted board begins with both at 0.
 *
 * The memory lives in the position count, which the browser keeps per board (positionCount.ts). Pure.
 */
import type { Axis } from './liveState.ts';
import type { SessionState, Transition } from './types.ts';

interface InhibitedTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

export interface InhibitedBlock {
  readonly reason: string;
  readonly remedy: string;
}

const AXES: readonly Axis[] = Object.freeze(['x', 'y', 'z', 'a', 'b', 'c']);
/** Run sets no position of these: any G28.3 or homing counts their motors again as well. */
const WITHOUT_BUTTON: readonly string[] = Object.freeze(['b', 'c']);
const INHIBITED = 2;

/** The newest read of an axis's mode; undefined when it was not read. */
export function axisMode(s: SessionState, a: Axis): unknown {
  const group = s.values[a];
  const single = s.values[a + 'am'];
  if (single && (!group || single.at >= group.at)) return single.status === 0 ? single.value : undefined;
  if (group?.status !== 0 || !group.value || typeof group.value !== 'object') return undefined;
  const fields = group.value as Record<string, unknown>;
  return fields['am'] ?? fields[a + 'am'];
}

/**
 * In this step the board took a write of this mode, or it ended and the board may hold it: the answer was lost, or it
 * was not saved (`er` 9 or 106). Nothing read has to say so later. Only in this step: that write stays the last one, and
 * homing or Set machine zero could never end it. A restart in the middle of it began both counts at 0.
 */
function written(before: SessionState, s: SessionState, axis: Axis): boolean {
  const { key, value, phase, outcome, exception } = s.settingWrite ?? {};
  if (key !== `${axis}am` || value !== INHIBITED || before.settingWrite?.phase !== 'writing') return false;
  const restarted = s.positionCount.check === 'refused' && before.positionCount.check !== 'refused';
  return phase === 'readback' || (!restarted && (outcome === 'unconfirmed' || outcome === 'interrupted' || exception !== undefined));
}

/** After every step of the session, whichever way a mode came in: an axis that is inhibited now is remembered. */
export function withInhibitedAxes(before: SessionState, result: Transition): Transition {
  const { state, effects } = result;
  if (before.values === state.values && before.settingWrite === state.settingWrite) return result;
  const known = state.positionCount.inhibited ?? [];
  const more = AXES.filter((axis) => !known.includes(axis) && (axisMode(state, axis) === INHIBITED || written(before, state, axis)));
  if (more.length === 0) return result;
  return { state: Object.freeze({ ...state, positionCount: { ...state.positionCount, inhibited: [...known, ...more] } }), effects };
}

/** These axes were homed, or their position was set, and the board confirmed it. One that is still inhibited stays. */
export function stepsCounted(t: InhibitedTx, axes: readonly string[]): void {
  const known = t.s.positionCount.inhibited;
  if (known === undefined) return;
  const counted = [...axes, ...WITHOUT_BUTTON];
  const inhibited = known.filter((axis) => !counted.includes(axis) || axisMode(t.s, axis) === INHIBITED);
  t.set({ positionCount: { ...t.s.positionCount, inhibited } });
}

/** Inhibited, and its position is not 0 or not known. */
function away(s: SessionState, axis: Axis): boolean {
  return axisMode(s, axis) === INHIBITED && s.live.mpo[axis] !== 0;
}

/** Inhibited before, and not since its position was established. */
function leftOpen(s: SessionState, axis: Axis): boolean {
  return s.positionCount.inhibited?.includes(axis) === true && axisMode(s, axis) !== INHIBITED;
}

/** The axes whose motors the next move could drive somewhere by itself. */
export function unsureMotors(s: SessionState): readonly Axis[] {
  return AXES.filter((axis) => away(s, axis) || leftOpen(s, axis));
}

export interface MotorReason {
  readonly cause: string;
  readonly until: string;
}

function awayText(s: SessionState, axis: Axis): MotorReason {
  const name = axis.toUpperCase();
  const at = s.live.mpo[axis];
  const where = at === undefined ? 'its position is not known' : `it reads ${String(Number(at.toFixed(3)))}`;
  return { cause: `${name} is inhibited (${axis}am=2) and ${where}.`, until: `Motion stays blocked until ${name} reads 0.` };
}

/** Where Run has the way out: no button sets the position of A. */
function wayOut(axis: Axis): string {
  if (axis === 'a') return 'Type G28.3 A0 in the Terminal.';
  return WITHOUT_BUTTON.includes(axis) ? 'Change its mode on the Board page, then set machine zero.' : 'Use Home or Set machine zero.';
}

/**
 * Why nothing may move now, or null. `except`: the axes of a homing, which is a way out for them.
 *
 * A job that runs was checked with every inhibited axis at 0, and its modes cannot change: words for such an axis move
 * its position only, and its step target stays 0. Then a position away from 0 is no reason.
 */
export function inhibitedBlock(s: SessionState, { except = [], inJob = false }: { readonly except?: readonly string[]; readonly inJob?: boolean } = {}): InhibitedBlock | null {
  const axis = unsureMotors(s).find((a) => !except.includes(a) && !(inJob && away(s, a)));
  if (axis === undefined) return null;
  const { cause, until } = motorReason(s, axis);
  return { reason: cause + ' ' + until, remedy: wayOut(axis) };
}

function motorReason(s: SessionState, axis: Axis): MotorReason {
  const name = axis.toUpperCase();
  if (away(s, axis)) return awayText(s, axis);
  return {
    cause: `The motor of ${name} may not be where its position says.`,
    until: `Motion stays blocked until ${name} is re-homed or its position is set.`,
  };
}

/** Every axis that would block a new job, with the same words as the first refusal. */
export function inhibitedReasons(s: SessionState): readonly (MotorReason & {
  readonly axis: Axis; readonly needsZero: boolean; readonly remedy: string;
})[] {
  return unsureMotors(s).map(axis => ({
    axis, needsZero: away(s, axis), remedy: wayOut(axis), ...motorReason(s, axis),
  }));
}
