/**
 * The offset in force, proven at rest: machine minus work position. It holds the saved offset, the G92 and a tool
 * length, and it is right after a job's M30, when `ofs` still prints that job's (schema offsetAddsUp).
 *
 * The proof is three reads in this order, `mpo`, `pos`, `mpo`, with the same machine position before and after the
 * work position, and nothing but reads written since the first. Then the `pos` read keeps that machine position
 * (ReadValue.machine). The next line takes it away again, as do a reset and a new connection; a read, the spindle and
 * the coolant do not. Pure.
 */
import { offsetAddsUp } from '@synthetos/schema';
import type { AxisValues } from '@synthetos/safety';
import { motionLineKind, type MotionLineKind } from './motionLines.ts';
import { totalOffsetOld } from '../offsetParts.ts';
import type { JobState, ReadValue, SessionEffect, SessionEvent, SessionState, Transition } from './types.ts';

/** The three reads, in the order that proves the offset. */
export const REST_TOKENS: readonly string[] = Object.freeze(['mpo', 'pos', 'mpo']);

const XYZ = ['X', 'Y', 'Z'] as const;
type Xyz = Readonly<Record<'x' | 'y' | 'z', number>>;

/** These change neither an offset nor the position, and may be pressed while a file is being checked. */
const OUTPUTS: ReadonlySet<MotionLineKind | undefined> = new Set(['spindle', 'spindleOff', 'coolant', 'coolantOff']);

/** Nor do these: the status reports, the heartbeat, line mode and the job's run-time values. Connect writes them too. */
const LINK: ReadonlySet<string | undefined> = new Set(['configureReports', 'lineMode', 'jobRuntime']);

/** A read is the one line written with neither a motion line's mark nor an intent (reducers/writing.ts). */
function ownLine(effect: SessionEffect): boolean {
  if (effect.kind !== 'writeLine' || (effect.motion === undefined && effect.intent === undefined)) return false;
  return !LINK.has(effect.intent) && !OUTPUTS.has(motionLineKind(effect.line));
}

const samePlace = (a: ReadValue, b: ReadValue): boolean => a.status === 0 && b.status === 0 && JSON.stringify(a.value) === JSON.stringify(b.value);

function forget(state: SessionState): SessionState {
  const { restReads: _reads, ...rest } = state;
  const pos = state.values['pos'];
  if (pos?.machine === undefined) return state.restReads === undefined ? state : rest;
  const { machine: _machine, ...plain } = pos;
  return { ...rest, values: { ...state.values, pos: plain } };
}

function observe(before: SessionState, state: SessionState): SessionState {
  const { mpo, pos } = state.values;
  const reads = state.restReads;
  if (pos !== undefined && pos !== before.values['pos'] && reads !== undefined) return { ...state, restReads: { mpo: reads.mpo, pos } };
  if (mpo === undefined || mpo === before.values['mpo']) return state;
  const next = { ...state, restReads: { mpo } };
  if (pos === undefined || reads?.pos !== pos || !samePlace(reads.mpo, mpo)) return next;
  return { ...next, values: { ...state.values, pos: { ...pos, machine: mpo.value } } };
}

/** Runs after every event of the workspace reducer. */
export function withRestOffset(before: SessionState, event: SessionEvent, result: Transition): Transition {
  const reset = event.type === 'inbound' && event.event.kind === 'Banner';
  const over = reset || before.epoch !== result.state.epoch || result.effects.some(ownLine);
  const state = over ? forget(result.state) : observe(before, result.state);
  return state === result.state ? result : { state: Object.freeze(state), effects: result.effects };
}

/**
 * The check of the open file from the values as they are. Undefined while `ofs` does not add up: it is an old one, or a
 * tool length was kept. Also while `mpo` was read before the last move: a file with its own G92 starts from it. Then
 * the full prep reads come first and prove both (jobOffsets.ts refreshPrep).
 */
export function loadCheck(s: SessionState, source: JobState['source']): JobState['check'] {
  return totalOffsetOld(s) || positionOld(s) ? undefined : { purpose: 'load', epoch: s.epoch, source };
}

/** The reports say that the machine stands somewhere else than the last `mpo` read does. */
function positionOld({ values, live }: SessionState): boolean {
  const read = values['mpo']?.value as Readonly<Record<string, unknown>> | null | undefined;
  return (['x', 'y', 'z'] as const).some((axis) => Math.abs(Number(read?.[axis]) - Number(live.mpo[axis])) > 0.01);
}

const xyz = (v: AxisValues | undefined): Xyz | null =>
  v?.X === undefined || v.Y === undefined || v.Z === undefined ? null : { x: v.X, y: v.Y, z: v.Z };

interface OffsetReads {
  /** `ofs` as read, and the work position with the machine position it was proven with, all mm. */
  readonly ofs: AxisValues | undefined;
  readonly work: AxisValues | undefined;
  readonly machine: AxisValues | undefined;
  /** The saved offset of the board's system and the G92 in force, mm. */
  readonly saved: AxisValues | undefined;
  readonly g92: AxisValues | undefined;
  readonly inInches: boolean;
}

/**
 * The tool length in force (G43.1), which the board does not report on its own, mm. None while `ofs` is the sum of its
 * parts. Otherwise what the proven offset holds beyond them, and undefined (not read) without that proof: never a
 * guess from `ofs`, which can be an old one.
 */
export function toolLength(reads: OffsetReads): AxisValues | undefined {
  const [ofs, work, machine, saved, g92] = [reads.ofs, reads.work, reads.machine, reads.saved, reads.g92].map(xyz);
  if (!saved || !g92) return undefined;
  const none = { X: 0, Y: 0, Z: 0 };
  if (ofs && offsetAddsUp(ofs, [saved, g92], reads.inInches)) return none;
  if (!work || !machine) return undefined;
  const total = { x: machine.x - work.x, y: machine.y - work.y, z: machine.z - work.z };
  if (offsetAddsUp(total, [saved, g92], reads.inInches)) return none;
  return Object.fromEntries(XYZ.map((axis) => {
    const a = axis.toLowerCase() as 'x' | 'y' | 'z';
    return [axis, Math.round((total[a] - saved[a] - g92[a]) * 1e4) / 1e4];
  }));
}
