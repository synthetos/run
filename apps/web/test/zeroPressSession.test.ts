/**
 * The Zero step says zero is set only while it is: the real session on the simulated board, never homed (CZ-1). One
 * test for each way the words outlived the zero, or came before it.
 */
import { afterEach, expect, it } from 'vitest';
import { confirmFor, EN_APPROVED, JOBS_RELEASE, load, runUntil } from '../../../packages/machine/test/jobHarness.ts';
import { harness } from '../../../packages/machine/test/sessionHarness.ts';
import { PORT } from '../../../packages/machine/test/simTransport.ts';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { sendWithPlan, zeroPress } from '../src/workspace/zeroAdoption.ts';
import { liveModel, view, type Snapshot } from './jobFixtures.ts';

type Axis = 'x' | 'y' | 'z';
type Dev = { setMachinePosition(p: object): void; injectRefusal(line: RegExp, status: number): void };
const XYZ = ['x', 'y', 'z'] as const;
const PLAIN = 'G21 G90\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n';

/** The board with an old zero in G54, the tool at 50, 40, 30, and `text` open in Run. */
async function rig(text = PLAIN) {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const b of new TextEncoder().encode('G10 L2 P1 X-3 Y-4 Z-5\n')) h.device.receive(b, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  const board = h.device as unknown as Dev;
  board.setMachinePosition({ x: 50, y: 40, z: 30 });
  await h.run(3000);
  const bytes = new TextEncoder().encode(text);
  const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
  activeJobStore.value.value = reviseJob(SEED_JOB, { file: { projectId: null, fileId: null, name: 'w.nc', size: bytes.length, hash: 'a'.repeat(64) } });
  currentFile.value = { name: 'w.nc', bytes, preview };
  const { model } = liveModel(h.session.snapshot as unknown as Snapshot);
  const sync = () => {
    // A finished job marks every step done: look at the step as it stands for the next start.
    const s = { ...h.session.snapshot, job: null } as unknown as Snapshot;
    const v = view(s);
    const axes = XYZ.map((axis) => ({ axis, work: s.live.pos[axis] ?? null, machine: null, homed: null }));
    model.live.value = { ...v, message: { ...v.message, dro: { axes } } } as unknown as typeof v;
  };
  sync();
  return {
    h,
    board,
    press: async (...axes: Axis[]) => {
      sync();
      await sendWithPlan(model, () => Promise.resolve(h.session.request({ intent: 'setWorkZero', axes }).allowed ? null : 'refused'), { op: 'setZero', axes });
    },
    ask: async (request: Parameters<typeof h.session.request>[0]) => {
      expect(h.session.request(request).allowed).toBe(true);
      await h.run(5000);
    },
    /** What the card says, and whether the step has its tick. */
    shown: () => {
      sync();
      const { steps } = stepValues({ state: { status: 'ready', fileName: 'w.nc', result: preview } } as never, model, 'file');
      return [zeroPress.value, steps.find((s) => s.id === 'zero')?.state === 'done'];
    },
    run: async (job = text) => {
      await load(h, job);
      expect(h.session.startJob([], confirmFor(h)).allowed).toBe(true);
      expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 60_000)).toBe(true);
      await h.run(3000);
    },
  };
}
const SET = ['here', true];
const OPEN = [null, false];
afterEach(() => {
  currentFile.value = null;
  activeJobStore.value.value = null;
});

it('X, Y and Z set and read back: the words and the tick', async () => {
  const r = await rig();
  await r.press(...XYZ);
  await r.h.run(2500);
  expect(r.shown()).toEqual(SET);
});

it('a. the board refuses Z and Stop job is pressed: the step stays open', async () => {
  const r = await rig();
  await r.press('x');
  await r.h.run(2500);
  await r.press('y');
  await r.h.run(2500);
  r.board.injectRefusal(/G10 L20.*Z/, 108);
  await r.press('z');
  r.h.session.request({ intent: 'stopJob' });
  await r.h.run(4000);
  expect(r.shown()).toEqual(OPEN);
});

it('b. the board restarts: Set position does not bring the tick back', async () => {
  const r = await rig();
  await r.press(...XYZ);
  await r.h.run(2500);
  r.h.device.receive(0x18, false);
  await r.h.run(4000);
  await r.ask({ intent: 'ackFault' });
  await r.ask({ intent: 'setMachinePosition', axes: [...XYZ] });
  expect(r.h.session.snapshot.overlays).toEqual([]);
  expect(r.shown()).toEqual(OPEN);
});

it.each([['names G54', PLAIN.replace('G90', 'G90 G54')], ['names no system', PLAIN]])('c. zeroed in G55, then a job puts the board in G54 (the file %s)', async (_name, text) => {
  const r = await rig(text);
  await r.ask({ intent: 'selectCoordSystem', system: 2 });
  await r.press(...XYZ);
  await r.h.run(2500);
  // The file that names no system cuts in G55 now, so there the zero is set.
  expect(r.shown()).toEqual(text === PLAIN ? SET : OPEN);
  await r.run();
  expect(r.shown()).toEqual(OPEN);
});

it('c. zeroed in G55 for a file that cuts in G55: set', async () => {
  const r = await rig(PLAIN.replace('G90', 'G90 G55'));
  await r.ask({ intent: 'selectCoordSystem', system: 2 });
  await r.press(...XYZ);
  await r.h.run(2500);
  expect(r.shown()).toEqual(SET);
});

const TWO = 'G21 G90 G54\nG0 X0 Y0\nG1 X20 Y10 F600\nG55\nG1 X0 F600\nM30\n';

/** The file cuts in G54 and G55, and both were zeroed here. */
async function bothSet() {
  const r = await rig(TWO);
  await r.press(...XYZ);
  await r.h.run(2500);
  expect(r.shown()).toEqual(OPEN);
  await r.ask({ intent: 'selectCoordSystem', system: 2 });
  expect(r.shown()).toEqual(OPEN);
  await r.press(...XYZ);
  expect(r.shown()).toEqual(OPEN);
  await r.h.run(2500);
  expect(r.shown()).toEqual(SET);
  return r;
}

it('a file in G54 and G55: set only once both are zeroed and read back; a job that leaves the zeros keeps it', async () => {
  const r = await bothSet();
  await r.run('G21 G90\nG0 X1\nM30\n');
  expect(r.shown()[1]).toBe(true);
});

it.each([['G54', 'P1'], ['G55', 'P2']])('a file in G54 and G55: a later change of %s alone takes it away', async (_system, p) => {
  const r = await bothSet();
  await r.run(`G21 G90\nG10 L2 ${p} Z-9\nG0 X1\nM30\n`);
  expect(r.shown()).toEqual(OPEN);
});

it('d. a file that writes the offset itself takes the tick away', async () => {
  const r = await rig('G21 G90\nG10 L2 P1 Z-9\nG0 X1\nM30\n');
  await r.press(...XYZ);
  await r.h.run(2500);
  await r.run();
  expect(r.shown()).toEqual(OPEN);
});

const LENGTH = 'G21 G90\nG43.1 Z6\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n';

it('a file with its own tool length (G43.1): set', async () => {
  const r = await rig(LENGTH);
  await r.press(...XYZ);
  await r.h.run(2500);
  expect(r.shown()).toEqual(SET);
});

it('the same file on a board that kept a length from an earlier job: it cuts from another height, so not set (ZW-1)', async () => {
  const r = await rig(LENGTH);
  await r.run('G21 G90\nG43.1 Z4\nG0 X1\nM30\n');
  await r.press(...XYZ);
  await r.h.run(2500);
  expect(r.h.session.snapshot.notices.workZeros?.[1]).toBeDefined();
  expect(r.shown()).toEqual(OPEN);
});

it('a kept length, and a file without one: the zero holds it, so set', async () => {
  const r = await rig();
  await r.run('G21 G90\nG43.1 Z4\nG0 X1\nM30\n');
  await r.press(...XYZ);
  await r.h.run(2500);
  expect(r.shown()).toEqual(SET);
});

it('e. axes pressed one after the other: nothing is said before the last read-back', async () => {
  const r = await rig();
  await r.press('x');
  await r.h.run(2500);
  await r.press('y');
  await r.h.run(2500);
  await r.press('z');
  expect(r.shown()).toEqual(OPEN);
  let first: unknown = null;
  for (let ms = 0; ms < 2500 && first === null; ms += 10) {
    await r.h.run(10);
    if (r.shown()[0] !== null) first = r.h.session.snapshot.live.pos.z;
  }
  expect(first).toBe(0);
  expect(r.shown()).toEqual(SET);
});
