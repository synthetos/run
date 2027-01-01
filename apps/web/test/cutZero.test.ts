/**
 * Run's Work zero row, the plan comparison and the start question use the system the file cuts in (ZR-1, ZR-2).
 * The real session on the simulated board; the page's own functions on its snapshots.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { startFingerprint } from '../src/workspace/run/startConfirmation.ts';
import { confirmFor, EN_APPROVED, JOBS_RELEASE, load, runUntil } from '../../../packages/machine/test/jobHarness.ts';
import { harness } from '../../../packages/machine/test/sessionHarness.ts';
import { PORT } from '../../../packages/machine/test/simTransport.ts';
import type { CutSystems } from '@synthetos/gcode';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { boardZeroCheck } from '../src/workspace/boardZeroCheck.ts';
import { pathZero, toolInPath } from '../src/preview/livePlacement.ts';
import { PLANNED_FRAME } from '../src/preview/pathFrame.ts';
import { liveFrame, type LiveFrame } from '../src/preview/sceneModel.ts';
import { cutShift, cutZero, cutZeroText, pathInSystem, systemToSelect, zeroedHere } from '../src/workspace/cutZero.ts';
import { activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import type { ZeroPoint } from '../src/workspace/jobUi.ts';
import type { Snapshot } from './jobFixtures.ts';

type Dev = { setMachinePosition(p: object): void };
type Axis = 'x' | 'y' | 'z';
const PLAIN = 'G21 G90\nG0 X0 Y0\nG1 Z-1 F300\nG1 X20 Y10 F600\nM30\n';
const G54 = PLAIN.replace('G90', 'G90 G54');
const OLD_G54 = { x: -3, y: -4, z: -5 };
const OLD_G55 = { x: -6, y: -7, z: -8 };
const HERE = { x: 50, y: 40, z: 30 };

/** A board with an old zero in G54 and in G55, the tool at 50, 40, 30, never homed. */
async function rig(text: string) {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 X-3 Y-4 Z-5', 'G10 L2 P2 X-6 Y-7 Z-8']) for (const b of new TextEncoder().encode(`${line}\n`)) h.device.receive(b, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  (h.device as unknown as Dev).setMachinePosition(HERE);
  await h.run(3000);
  const cuts = analyseBytes(new TextEncoder().encode(text), { dialect: 'tinyg-en', mode: 'full' }).result.cutSystems;
  const snapshot = () => h.session.snapshot as unknown as Snapshot;
  return {
    h,
    ask: async (request: Parameters<typeof h.session.request>[0]) => { expect(h.session.request(request).allowed).toBe(true); await h.run(5000); },
    zero: async (...axes: Axis[]) => { expect(h.session.request({ intent: 'setWorkZero', axes }).allowed).toBe(true); await h.run(2500); },
    setHere: () => zeroedHere(snapshot(), cuts),
    from: () => cutZero(snapshot(), cuts),
    /** Against a plan saved for this file. */
    against: (plan: ZeroPoint) => boardZeroCheck(snapshot(), plan, cuts).zero,
    run: async () => {
      await load(h, text);
      expect(h.session.startJob([], confirmFor(h)).allowed).toBe(true);
      expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 60_000)).toBe(true);
      await h.run(3000);
    },
  };
}
const G55 = { intent: 'selectCoordSystem', system: 2 } as const;
afterEach(() => { activeJobStore.value.value = null; });

it('only X zeroed: the row stays until Y and Z are zeroed too (ZR-1a)', async () => {
  const r = await rig(PLAIN);
  expect(r.setHere()).toBe(false);
  await r.zero('x');
  expect(r.setHere()).toBe(false);
  await r.zero('y');
  expect(r.setHere()).toBe(false);
  await r.zero('z');
  expect(r.setHere()).toBe(true);
});

it('a reset, Acknowledge and Set position bring the row back for good (ZR-1b)', async () => {
  const r = await rig(PLAIN);
  await r.zero('x', 'y', 'z');
  expect(r.setHere()).toBe(true);
  r.h.device.receive(0x18, false);
  await r.h.run(4000);
  await r.ask({ intent: 'ackFault' });
  await r.ask({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] });
  expect(r.h.session.snapshot.overlays).toEqual([]);
  expect(r.setHere()).toBe(false);
});

it('zeroed in G55, the file cuts in G54: the zero, the plan and the row are G54\'s (ZR-2)', async () => {
  const r = await rig(G54);
  await r.ask(G55);
  await r.zero('x', 'y', 'z');
  expect(r.from()).toMatchObject({ systems: ['G54'], zero: OLD_G54, known: true });
  expect(r.setHere()).toBe(false);
  expect(r.against(HERE).state).toBe('differs');
  expect(r.against(OLD_G54).state).toBe('match');
});

it('names the system to select only while the board is in another one than the file\'s single one (SY-4)', async () => {
  const r = await rig(G54);
  const select = (systems: CutSystems['systems']) => systemToSelect(r.h.session.snapshot as unknown as Snapshot, { systems, known: true });
  expect(select(['G54'])).toBeNull();
  await r.ask(G55);
  expect(select(['G54'])).toBe('G54');
  expect(select(['G55'])).toBeNull();
  expect(select(['board'])).toBeNull();
  expect(select([])).toBeNull();
  expect(select(['G54', 'G55'])).toBeNull();
  expect(systemToSelect(null, { systems: ['G54'], known: true })).toBeNull();
});

it('a file that names none cuts in the board\'s own system; its M30 puts the board back in G54 for the second start', async () => {
  const r = await rig(PLAIN);
  await r.ask(G55);
  await r.zero('x', 'y', 'z');
  expect(r.from()).toMatchObject({ systems: ['G55'], zero: HERE });
  expect(r.setHere()).toBe(true);
  await r.run();
  // The board still prints G55's offset (WZ-3): no number, and nothing matches, until its next G-code line.
  expect(r.from()).toMatchObject({ systems: ['G54'], known: false, each: [{ system: 'G54', zero: null }] });
  expect(cutZeroText(r.from())).toBe('G54 not known');
  for (const plan of [HERE, OLD_G54]) expect(r.against(plan)).toMatchObject({ state: 'differs', comparable: false });
  expect(r.setHere()).toBe(false);
  await r.ask({ intent: 'selectCoordSystem', system: 1 });
  expect(r.from()).toMatchObject({ systems: ['G54'], zero: OLD_G54, known: true });
  expect(r.against(HERE)).toMatchObject({ state: 'differs', plan: HERE });
  expect(r.against(OLD_G54).state).toBe('match');
});

it('a temporary offset moves every system, and a zero set before it does not stand', async () => {
  const r = await rig(G54);
  await r.zero('x', 'y', 'z');
  (r.h.device as unknown as Dev).setMachinePosition({ ...HERE, z: 35 });
  await r.h.run(3000);
  await r.ask({ intent: 'tempOffset', axes: ['z'] });
  expect(r.setHere()).toBe(false);
  await r.ask(G55);
  expect(r.from().zero).toEqual({ x: 50, y: 40, z: 35 });
});

it.each([
  ['cuts in two systems', PLAIN.replace('M30', 'G55\nG1 X1\nM30').replace('G90', 'G90 G54'), 'G54 X -3.000 Y -4.000 Z -5.000 (machine), G55 X -6.000 Y -7.000 Z -8.000 (machine)'],
  ['writes its own zero', G54.replace('G0', 'G10 L2 P1 Z-9\nG0'), 'X -3.000 Y -4.000 Z -5.000 (machine)'],
])('a file that %s is never "Matches your plan."', async (_name, text, words) => {
  const r = await rig(text);
  // The other systems are read when the file is loaded.
  await load(r.h, text);
  for (const plan of [OLD_G54, OLD_G55]) {
    const zero = r.against(plan);
    expect(zero).toMatchObject({ state: 'differs', comparable: false });
  }
  expect(cutZeroText(r.from())?.replaceAll('−', '-')).toBe(words);
  await r.zero('x', 'y', 'z');
  expect(r.setHere()).toBe(false);
});

it('a system the board has not reported yet is not compared, and is said to be not known', async () => {
  const r = await rig(PLAIN);
  const cuts = { systems: ['G55'], known: true } as const;
  const s = r.h.session.snapshot as unknown as Snapshot;
  expect(cutZero(s, cuts)).toMatchObject({ systems: ['G55'], known: false });
  expect(cutZeroText(cutZero(s, { ...cuts, systems: ['G54', 'G55'] }))).toMatch(/^G54 X .*, G55 not known$/);
  expect(cutZero(null)).toMatchObject({ zero: null });
  expect(cutZeroText(cutZero(null))).toBeNull();
});

/** Where the view draws the path's origin, and the tool on the path while the position is not set. */
function drawn(s: Snapshot, shift: readonly [number, number, number]) {
  const frame = liveFrame(s?.live as never) as LiveFrame;
  const { toPath } = pathInSystem(PLANNED_FRAME, shift);
  return { zero: pathZero(frame, toPath), tool: toolInPath(frame, toPath) };
}

it('the view draws the part at the zero the file cuts from, before and after the run (SY-2)', async () => {
  const r = await rig(G54);
  await r.ask(G55);
  await r.zero('x', 'y', 'z');
  const now = () => r.h.session.snapshot as unknown as Snapshot;
  const cuts = { systems: ['G54'], known: true } as const;
  const before = drawn(now(), cutShift(now(), cuts));
  expect(before.zero).toEqual([-3, -4, -5]);
  expect(before.tool).toEqual([53, 44, 35]);
  await r.run();
  expect(cutShift(now(), cuts)).toEqual([0, 0, 0]);
  expect(drawn(now(), cutShift(now(), cuts)).zero).toEqual([-3, -4, -5]);
});

it('no shift without one known system, and none in a job whose reports leave the system out', async () => {
  const r = await rig(G54);
  await r.ask(G55);
  const s = r.h.session.snapshot as unknown as NonNullable<Snapshot>;
  const one = { systems: ['G54'], known: true } as const;
  expect(cutShift(s, one, true)).toEqual([3, 3, 3]);
  expect(cutShift({ ...s, live: { ...s.live, srList: ['posx'] } }, one, true)).toEqual([0, 0, 0]);
  expect(cutShift({ ...s, live: { ...s.live, srList: ['posx'] } }, one)).toEqual([3, 3, 3]);
  expect(cutShift(s, { systems: ['G54', 'G55'], known: true })).toEqual([0, 0, 0]);
  expect(cutShift(s, { ...one, known: false })).toEqual([0, 0, 0]);
  expect(cutShift(null, one)).toEqual([0, 0, 0]);
  expect(cutShift(s)).toEqual([0, 0, 0]);
});

it('no shift for a file that takes away the G92 the board has (WZ-5)', async () => {
  const r = await rig(G54);
  await r.ask(G55);
  const now = () => r.h.session.snapshot as unknown as Snapshot;
  const clears = { systems: ['G54'], known: true, clears: true } as const;
  expect(cutShift(now(), clears)).toEqual([3, 3, 3]);
  await r.ask({ intent: 'tempOffset', axes: ['z'] });
  expect(cutShift(now(), clears)).toEqual([0, 0, 0]);
  expect(cutShift(now(), { systems: ['G54'], known: true })).toEqual([3, 3, 3]);
});

it('a plan from the stock is not compared either', async () => {
  const r = await rig(G54.replace('M30', 'G55\nG1 X1\nM30'));
  activeJobStore.value.value = reviseJob(SEED_JOB, {});
  const cuts = { systems: ['G54', 'G55'], known: true } as const;
  expect(boardZeroCheck(r.h.session.snapshot as unknown as Snapshot, null, cuts).zero).toMatchObject({ source: 'setup', state: 'differs', comparable: false });
});

it.each(['G92 Z10', 'G43.1 Z10'])('a plan matching the original G54 cannot match after %s', async word => {
  const r = await rig(G54.replace('G1 Z-1', word + '\nG1 Z-1'));
  expect(r.from().known).toBe(false);
  expect(r.against(OLD_G54)).toMatchObject({ state: 'differs', comparable: false });
});

it.each(['G92.1', 'G92.2', 'G49'])('a file with %s before the cut is compared only while the board has no temporary offset', async (code) => {
  const text = G54.replace('G0 X0', `${code}\nG0 X0`);
  const r = await rig(text);
  // The board's saved offsets are read when the file is loaded; until then nothing says "match".
  expect(r.against(OLD_G54).state).toBe('differs');
  await load(r.h, text);
  expect(r.against(OLD_G54).state).toBe('match');
  await r.zero('z');
  const now = { ...OLD_G54, z: 30 };
  expect(r.against(now).state).toBe('match');
  await r.ask({ intent: 'tempOffset', axes: ['x'] });
  expect(r.from()).toMatchObject({ zero: { ...now, x: 50 }, known: false });
  expect(r.against({ ...now, x: 50 })).toMatchObject({ state: 'differs', comparable: false });
});

it('a G92 for a rotary axis only leaves the comparison as it is', async () => {
  const text = G54.replace('G0 X0', 'G92 A0\nG0 X0');
  const r = await rig(text);
  await load(r.h, text);
  expect(r.against(OLD_G54).state).toBe('match');
});

type Three = readonly [number, number, number];

/** What the board of 2026-12-31 answered: G54 at 3, 11, G55 at -4.978, -6.606, in mm or in inches. */
function readings(coor: number, ofs: Three, g92: Three | null, inch = false) {
  const group = ([x, y, z]: Three, k = 1) => ({ status: 0, value: { x: Number((x / k).toFixed(3)), y: Number((y / k).toFixed(3)), z: Number((z / k).toFixed(3)) } });
  const k = inch ? 25.4 : 1;
  const s = { live: { coor, unit: inch ? 0 : 1 }, notices: {}, overlays: [], positionCount: { trusted: true, zeros: {}, start: null }, values: { ofs: group(ofs), ...(g92 && { g92: group(g92, k) }), g54: group([3, 11, 0], k), g55: group([-4.978, -6.606, 0], k) } } as unknown as Snapshot;
  return counting(s, ofs, inch);
}

/** The same board at machine 40, 30, 20, counting its work position from `from`; `mpo` is mm, `pos` in the reports' units. */
function counting(s: Snapshot, from: Three, inch = false): Snapshot {
  const at = [40, 30, 20] as const;
  const [x, y, z] = at.map((m, i) => Number(((m - from[i]!) / (inch ? 25.4 : 1)).toFixed(3)));
  return { ...s, live: { ...s.live, unit: inch ? 0 : 1, mpo: { x: at[0], y: at[1], z: at[2] }, pos: { x, y, z } } } as unknown as Snapshot;
}
const IN_G54 = { x: 3, y: 11, z: 0 };
const IN_G55 = { x: -4.978, y: -6.606, z: 0 };

for (const inch of [false, true]) it(`a board in ${inch ? 'inches' : 'mm'}: each system's zero is right when the readings agree, with a G92 too`, () => {
  const near = (zero: ZeroPoint | null, want: ZeroPoint) => { for (const a of ['x', 'y', 'z'] as const) expect(Math.abs(zero![a] - want[a])).toBeLessThan(0.03); };
  const plain = readings(1, [3, 11, 0], [0, 0, 0], inch);
  near(cutZero(plain, { systems: ['G54'], known: true }).zero, IN_G54);
  near(cutZero(plain, { systems: ['G55'], known: true }).zero, IN_G55);
  const shifted = readings(1, [5, 11, 0], [2, 0, 0], inch);
  for (const [system, want] of [['board', IN_G54], ['G54', IN_G54], ['G55', IN_G55]] as const) {
    expect(cutZero(plain, { systems: [system], known: true }).known).toBe(true);
    const cut = cutZero(shifted, { systems: [system], known: true });
    expect(cut.known).toBe(true);
    near(cut.zero, { ...want, x: want.x + 2 });
  }
});

it.each([
  ['after the M30 of a job in G55', readings(1, [-4.978, -6.606, 0], [0, 0, 0])],
  ['after the M30 of a job with a G92', readings(1, [5, 11, 0], [0, 0, 0])],
  ['right after a G92, while ofs is the plain zero', readings(1, [3, 11, 0], [2, 0, 0])],
  ['with a tool length kept from the last job', readings(1, [3, 11, 2], [0, 0, 0])],
  ['in inches, a hundredth of an inch apart', readings(1, [3.254, 11, 0], [0, 0, 0], true)],
])('%s nothing is compared (WZ-3)', (_name, s) => {
  for (const system of ['board', 'G54', 'G55'] as const) {
    const cuts = { systems: [system], known: true };
    expect(cutZero(s, cuts).known).toBe(false);
    for (const plan of [IN_G54, IN_G55, cutZero(s, cuts).zero!]) expect(boardZeroCheck(s, plan, cuts).zero).toMatchObject({ state: 'differs', comparable: false });
    expect(cutZeroText(cutZero(s, cuts))).toBe(`${system === 'board' ? 'G54' : system} not known`);
  }
  // The drawing goes by the board's position, which is right.
  expect(cutShift(s, { systems: ['G54'], known: true })).toEqual([0, 0, 0]);
  expect(cutShift(s, { systems: ['G55'], known: true })[0]).toBeCloseTo(-7.978, 1);
});

describe('a tool length of 2 mm kept from the last job (WZ-4)', () => {
  const KEPT = { x: 3, y: 11, z: 2 };
  const kept = (workZeros: object, g92: readonly [number, number, number] = [0, 0, 0], ofs: readonly [number, number, number] = [3, 11, 2]) => ({ ...readings(1, ofs, g92), notices: { workZeros } }) as unknown as Snapshot;
  const g54 = { systems: ['G54'], known: true } as const;

  it('X, Y and Z zeroed here: compared again, with the length in it, in the other system too', () => {
    const s = kept({ 1: KEPT });
    expect(cutZero(s, g54)).toMatchObject({ zero: KEPT, known: true });
    expect(zeroedHere(s, g54)).toBe(true);
    expect(boardZeroCheck(s, KEPT, g54).zero).toMatchObject({ state: 'match' });
    expect(cutZero(s, { systems: ['G55'], known: true })).toMatchObject({ zero: { ...IN_G55, z: 2 }, known: true });
    // The file takes the length away itself (G49): where it then cuts is not known.
    expect(cutZero(s, { ...g54, clears: true }).known).toBe(false);
  });

  it.each([
    ['Z was not zeroed', kept({ 1: { x: 3, y: 11 } })],
    ['another system was', kept({ 2: KEPT })],
    ['the total is no longer the one read back', kept({ 1: KEPT }, [0, 0, 0], [3, 11, 4])],
    ['a G92 is in force that the total leaves out', kept({ 1: KEPT }, [5, 0, 0])],
    // A job with G49 and G92 X0 Y0 Z0 at that zero: the total stays the same, and its M30 takes the G92 away.
    ['a job took the length away and the total is old (WZ-8)', counting(kept({ 1: KEPT }), [3, 11, 0])],
  ])('still nothing to compare when %s', (_name, s) => {
    expect(cutZero(s, g54).known).toBe(false);
    expect(zeroedHere(s, g54)).toBe(false);
  });
});

it('zeroed while a temporary offset was in force: the zero takes it away, so the M30 of a job moves nothing', async () => {
  const r = await rig(G54);
  await r.ask({ intent: 'tempOffset', axes: ['x'] });
  await r.zero('x', 'y', 'z');
  expect(r.setHere()).toBe(true);
  await r.run();
  expect(r.setHere()).toBe(true);
  expect(r.against(HERE)).toMatchObject({ state: 'match' });
});

it('a temporary offset set after the zero: after the M30 of a job nothing is compared (WZ-8)', async () => {
  const r = await rig(G54);
  await r.ask({ intent: 'tempOffset', axes: ['x'] });
  await r.run();
  // The M30 took the temporary offset away: X zero is at -3 again, and `ofs` still prints 50.
  expect(r.setHere()).toBe(false);
  expect(r.from().known).toBe(false);
  expect(r.against(HERE)).toMatchObject({ state: 'differs', comparable: false });
});

it('readings that add up are not enough: G43.1 Z5 and G92 X0 Y0 Z0 in one job leave a length that none of them shows', () => {
  const plain = readings(1, [3, 11, 0], [0, 0, 0]);
  const g54 = { systems: ['G54'], known: true } as const;
  expect(cutZero(plain, g54).known).toBe(true);
  expect(cutZero(counting(plain, [3, 11, 5]), g54).known).toBe(false);
  // Nor without a position.
  expect(cutZero({ ...plain, live: { ...plain.live, pos: {} } }, g54).known).toBe(false);
});

it('a board read in mm while a file in inches runs: the work position is in the units of the reports', () => {
  const s = counting(readings(1, [3, 11, 0], [0, 0, 0]), [3, 11, 0], true);
  const inMm = { ...s, values: { ...s.values, unit: { status: 0, value: 1, at: 1 } } } as Snapshot;
  expect(inMm.live.unit).toBe(0);
  expect(cutZero(inMm, { systems: ['G54'], known: true }).known).toBe(true);
});

it('a G92 that was not read leaves nothing to compare, and the numbers stay', () => {
  const cut = cutZero(readings(1, [3, 11, 0], null), { systems: ['G54'], known: true });
  expect(cut).toMatchObject({ known: false, zero: IN_G54 });
  expect(cutZeroText(cut)).toBe('X 3.000 Y 11.000 Z 0.000 (machine)');
});

it.each([
  ['in G55: nothing is compared until a zero is set', G54.replace('G54', 'G55'), false],
  ['with a G92 done long ago: nothing either', G54.replace('G0 X0', 'G92 X5\nG0 X0'), false],
  ['with a G92 still queued as the M30 was read: compared at once', G54.replace('G1 Z-1', 'G92 X5\nG1 Z-1'), true],
])('after the M30 of a job %s', async (_name, text, compared) => {
  const r = await rig(text);
  await r.run();
  const next = { systems: ['G54'], known: true } as const;
  const now = () => r.h.session.snapshot as unknown as Snapshot;
  expect(cutZero(now(), next).known).toBe(compared);
  if (!compared) expect(boardZeroCheck(now(), OLD_G54, next).zero).toMatchObject({ comparable: false });
  await r.zero('x', 'y', 'z');
  expect(zeroedHere(now(), next)).toBe(true);
  expect(cutZero(now(), next).known).toBe(true);
});

it('changing just the second system invalidates the confirmation to start', () => {
  const fingerprint = (z: number) => startFingerprint({
    file: 'two.nc', job: null, tools: [], report: null, board: OLD_G54,
    each: [{ system: 'G54', zero: OLD_G54 }, { system: 'G55', zero: { ...OLD_G55, z } }],
  });
  expect(fingerprint(1)).not.toBe(fingerprint(2));
});
