/**
 * Run's Work zero row, the plan comparison and the start question use the system the file cuts in (ZR-1, ZR-2).
 * The real session on the simulated board; the page's own functions on its snapshots.
 */
import { afterEach, expect, it } from 'vitest';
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

it('a reset, Acknowledge and "It hasn\'t moved" bring the row back for good (ZR-1b)', async () => {
  const r = await rig(PLAIN);
  await r.zero('x', 'y', 'z');
  expect(r.setHere()).toBe(true);
  r.h.device.receive(0x18, false);
  await r.h.run(4000);
  await r.ask({ intent: 'ackFault' });
  await r.ask({ intent: 'positionVerify' });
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
  expect(r.from()).toMatchObject({ systems: ['G54'], zero: OLD_G54 });
  expect(r.setHere()).toBe(false);
  expect(r.against(HERE).state).toBe('differs');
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

it('a system the board has not reported yet is not compared, and is said to be not read', async () => {
  const r = await rig(PLAIN);
  const cuts = { systems: ['G55'], known: true } as const;
  const s = r.h.session.snapshot as unknown as Snapshot;
  expect(cutZero(s, cuts)).toMatchObject({ systems: ['G55'], known: false });
  expect(cutZeroText(cutZero(s, { ...cuts, systems: ['G54', 'G55'] }))).toMatch(/^G54 X .*, G55 not read$/);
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

it('a plan from the stock is not compared either', async () => {
  const r = await rig(G54.replace('M30', 'G55\nG1 X1\nM30'));
  activeJobStore.value.value = reviseJob(SEED_JOB, {});
  const cuts = { systems: ['G54', 'G55'], known: true } as const;
  expect(boardZeroCheck(r.h.session.snapshot as unknown as Snapshot, null, cuts).zero).toMatchObject({ source: 'setup', state: 'differs', comparable: false });
});
