/**
 * The work zero the open file cuts from: the one rule for every place that compares it, names it or draws the job at
 * it (ZR-1, ZR-2). The board's `ofs` is the zero of the system it is in now; the file may cut in another one (gcode
 * cutSystems.ts). That one's zero is `ofs` moved by the difference of the two saved offsets, so a temporary offset
 * (G92) stays in it, as on the board. A file that names no system cuts in the board's own.
 *
 * `ofs` alone is not proof: after a job it can be that job's. It counts only while it adds up (schema offsetAddsUp),
 * or while it still is what a zero of X, Y and Z set here read back; and only while the position agrees with it.
 *
 * `known` is false when there is no single zero to compare: more than one system, a zero the file moves itself, an
 * offset on the board that the file takes away, or offsets not read or not in agreement. Nothing may then say
 * "Matches your plan.". Pure.
 */
import type { CutSystems } from '@synthetos/gcode';
import type { Vec3 } from '@synthetos/gcode-view';
import { offsetAddsUp } from '@synthetos/schema';
import type { LivePathFrame } from '../preview/pathFrame.ts';
import { boardZero, zeroText, type JobUi, type ZeroPoint } from './jobUi.ts';

type Snapshot = NonNullable<JobUi['snapshot']>;

/** Until the file is read there is nothing but the board's own system. */
const BOARDS_OWN: CutSystems = { systems: ['board'], known: true };
/** Two reads of one offset agree within this, mm: the board prints 3 decimals. */
const SAME_MM = 0.005;
const XYZ = ['x', 'y', 'z'] as const;
const NONE: Vec3 = [0, 0, 0];

export interface CutZero {
  /** The systems the file cuts in, by name; a system the board has not reported is left out. */
  readonly systems: readonly string[];
  /** Where it cuts from. While `known` is false, the zero of the system the board is in. Null until read. */
  readonly zero: ZeroPoint | null;
  readonly known: boolean;
  /** Each system's own zero. Null while the board's readings contradict each other or that system is not read. */
  readonly each: readonly { readonly system: string; readonly zero: ZeroPoint | null }[];
}

function value(s: Snapshot, token: string): unknown {
  const read = s.values[token];
  return read?.status === 0 ? read.value : undefined;
}

/** The board's system now, `G54` to `G59`, or null (G53, not read). */
export function activeCode(s: Snapshot): string | null {
  const coor = s.live.coor ?? value(s, 'coor');
  return typeof coor === 'number' && Number.isInteger(coor) && coor >= 1 && coor <= 6 ? `G${String(53 + coor)}` : null;
}

const inInches = (s: Snapshot): boolean => (value(s, 'unit') ?? s.live.unit) === 0;

/** A system's saved offset, or the `g92`, mm. The board prints it in the units it is in. */
function saved(s: Snapshot, system: string): ZeroPoint | null {
  const read = value(s, system.toLowerCase()) as Readonly<Record<string, unknown>> | null | undefined;
  const k = inInches(s) ? 25.4 : 1;
  const [x, y, z] = XYZ.map((a) => read?.[a]);
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number' ? { x: x * k, y: y * k, z: z * k } : null;
}

/** From the zero of the board's system now to `system`'s, mm, or null when it cannot be told. */
function shiftTo(s: Snapshot, system: string): ZeroPoint | null {
  const active = activeCode(s);
  if (system === active) return { x: 0, y: 0, z: 0 };
  const from = active === null ? null : saved(s, active);
  const to = saved(s, system);
  return from === null || to === null ? null : { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
}

/** `ofs` is the saved offset of the board's system plus `extra`: null when one of them was not read. */
function adds(s: Snapshot, extra: ZeroPoint | null): boolean | null {
  const total = boardZero(s);
  const active = activeCode(s);
  const own = active === null ? null : saved(s, active);
  return total === null || own === null || extra === null ? null : offsetAddsUp(total, [own, extra], inInches(s));
}

const same = (a: Partial<ZeroPoint> | undefined, b: ZeroPoint): boolean => XYZ.every((axis) => a?.[axis] !== undefined && Math.abs(a[axis] - b[axis]) <= SAME_MM);

/** What X, Y and Z read when they were zeroed in `system` on this connection (the session's `workZeros`). */
const zeroed = (s: Snapshot, system: string): Partial<ZeroPoint> | undefined => s.notices.workZeros?.[Number(system.slice(1)) - 53];

/**
 * A tool length kept from a job (G43.1) is in `ofs` and in no other reading, so `ofs` never adds up (WZ-4). It counts
 * again once X, Y and Z were zeroed here: their read-back was `ofs` with that length in it, and it is the same still.
 */
function settled(s: Snapshot): boolean {
  const total = boardZero(s);
  const active = activeCode(s);
  const g92 = saved(s, 'g92');
  return total !== null && active !== null && g92 !== null && same(g92, { x: 0, y: 0, z: 0 }) && same(zeroed(s, active), total);
}

/**
 * `ofs` is what the board counts its position with now: machine minus work position. That is new right after an M30,
 * which takes a G92 away and leaves `ofs` as it was (450.08 cm_coords.c:165 against :124; WZ-8). `pos` comes in the
 * units of the reports, which a running file can change; `mpo` is always mm.
 */
function inForce(s: Snapshot): boolean {
  const total = boardZero(s);
  const { mpo, pos } = s.live;
  const inch = (s.live.unit ?? value(s, 'unit')) === 0;
  const [x, y, z] = XYZ.map((a) => (mpo[a] ?? NaN) - (pos[a] ?? NaN) * (inch ? 25.4 : 1)) as [number, number, number];
  return total !== null && Number.isFinite(x + y + z) && offsetAddsUp(total, [{ x, y, z }], inch);
}

/** The readings explain `ofs`, and it is in force. Null when they were not read. */
function agrees(s: Snapshot): boolean | null {
  const sum = adds(s, saved(s, 'g92'));
  return sum === null ? null : (sum || settled(s)) && inForce(s);
}

/** The board has neither a G92 nor a tool length in force. */
const plain = (s: Snapshot): boolean => adds(s, { x: 0, y: 0, z: 0 }) === true;

/** The file's cuts are made from the zero the board has now: it does not move it, or takes away nothing the board has. */
const keepsZero = (s: Snapshot, cuts: CutSystems): boolean => cuts.known && (cuts.clears !== true || plain(s));

const tidy = (n: number): number => Math.round(n * 1e4) / 1e4;

export function zeroOf(s: Snapshot, system: string): ZeroPoint | null {
  const board = agrees(s) === false ? null : boardZero(s);
  const shift = shiftTo(s, system);
  return board === null || shift === null ? null : { x: tidy(board.x + shift.x), y: tidy(board.y + shift.y), z: tidy(board.z + shift.z) };
}

export function cutZero(s: JobUi['snapshot'], cuts: CutSystems = BOARDS_OWN): CutZero {
  if (s === null) return { systems: [], zero: null, known: true, each: [] };
  const board = boardZero(s);
  const active = activeCode(s);
  // The board's own system needs no name: `ofs` is its zero.
  const named = cuts.systems.length === 0 ? ['board' as const] : cuts.systems;
  const own = named.every((c) => c === 'board' || c === active);
  const systems = [...new Set(named.map((c) => (c === 'board' ? active : c)))].filter((c) => c !== null);
  const each = systems.map((system) => ({ system, zero: zeroOf(s, system) }));
  const known = cuts.known && (board === null || (keepsZero(s, cuts) && agrees(s) === true));
  if (own) return { systems, zero: board, known, each };
  const one = named.length === 1 ? (each[0]?.zero ?? null) : null;
  return { systems, zero: one ?? board, known: known && (one !== null || board === null), each };
}

/**
 * From the zero the board reports positions in to the one the file cuts from, mm: for the drawing, the depth and the
 * edges. None for a file with no single known zero. In a running job the board changes system on the file's own line,
 * so there it needs a report that carries `coor`; without one the drawing follows the board's position as it is.
 */
export function cutShift(s: JobUi['snapshot'], cuts: CutSystems = BOARDS_OWN, running = false): Vec3 {
  const [system, ...more] = cuts.systems;
  if (s === null || !keepsZero(s, cuts) || system === undefined || system === 'board' || more.length > 0) return NONE;
  if (running && s.live.srList?.includes('coor') !== true) return NONE;
  const shift = shiftTo(s, system);
  return shift === null ? NONE : [tidy(shift.x), tidy(shift.y), tidy(shift.z)];
}

/** The path's frame with the path's origin at the file's own zero. */
export function pathInSystem(path: LivePathFrame, shift: Vec3): LivePathFrame {
  const [x, y, z] = path.toPath;
  return { ...path, toPath: [x - shift[0], y - shift[1], z - shift[2]] };
}

/** The numbers for C31 and the start question's Details: one zero, or each system's by name. */
export function cutZeroText({ zero, each }: CutZero): string | null {
  if (zero === null) return null;
  if (each.length === 0 || (each.length === 1 && each[0]?.zero !== null)) return zeroText(zero);
  return each.map((e) => `${e.system} ${e.zero === null ? 'not known' : zeroText(e.zero)}`).join(', ');
}

/** The one system the file cuts in while the board is in another: a zero set now would go into the board's (SY-4). */
export function systemToSelect(s: JobUi['snapshot'], cuts: CutSystems = BOARDS_OWN): string | null {
  const [system, ...more] = cuts.systems;
  const active = s === null ? null : activeCode(s);
  return active === null || system === undefined || system === 'board' || more.length > 0 || system === active ? null : system;
}

/**
 * The systems the file cuts in where X, Y and Z were not all zeroed on this connection (the session's `workZeros`: read
 * back, and dropped with a reset, a homing or a set position), or the board no longer has those offsets.
 */
export function notZeroedHere(s: JobUi['snapshot'], cuts?: CutSystems): readonly string[] {
  return cutZero(s, cuts).each.filter(({ system, zero }) => zero === null || !same(zeroed(s as Snapshot, system), zero)).map(({ system }) => system);
}

/**
 * X, Y and Z were zeroed here in every system the file cuts in. Also for a file that moves its zero itself (G92): it
 * was set all the same. Not when the file takes away an offset the board has, or puts its own in the place of one (a
 * tool length kept from an earlier job, G43.1; ZW-1): then it cuts from another zero.
 */
export function zeroedHere(s: JobUi['snapshot'], cuts: CutSystems = BOARDS_OWN): boolean {
  if (s === null || agrees(s) !== true || !(keepsZero(s, cuts) || (cuts.moves === true && plain(s)))) return false;
  return cutZero(s, cuts).systems.length > 0 && notZeroedHere(s, cuts).length === 0;
}
