/** The plan takes a zero set in the system the open file cuts in, whichever that is (WK-2). */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { boardZeroCheck } from '../src/workspace/boardZeroCheck.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJob, activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import { plannedJob, sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';

const point = { x: 80, y: 40, z: -5 };
const command = { op: 'setZero', axes: ['x', 'y', 'z'] } as const;
const read = (value: unknown) => ({ value, status: 0, at: 12 });
const none = { x: 0, y: 0, z: 0 };

/** A homed board that stands at the G55 zero; G54 has its zero at the machine's. `coor`: the system it is in. */
function board(coor: number, extra: Record<string, unknown> = {}) {
  const ofs = coor === 2 ? point : none;
  const pos = { x: point.x - ofs.x, y: point.y - ofs.y, z: point.z - ofs.z };
  const s = snap({ missingSwitchAxes: [], ...extra });
  return { ...s, live: { ...s.live, coor, mpo: point, pos, unit: 1 },
    values: { coor: read(coor), unit: read(1), ofs: read(ofs), g54: read(none), g55: read(point), g92: read(none) } } as typeof s;
}

const done = { change: { kind: 'done', at: 12, workZero: point } };
const plan = () => plannedJob(activeJob.peek())?.placement.plannedZero;

function open(text: string): void {
  const bytes = new TextEncoder().encode(text);
  currentFile.value = { name: 'a.nc', bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
  activeJobStore.value.value = reviseJob(SEED_JOB, { file: { projectId: null, fileId: null, name: 'a.nc', size: bytes.length, hash: currentFile.value.preview!.hash } });
}

const cutting = (system: string): string => `G21 G90 ${system}\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n`;

/** Presses XYZ while the board is in `coor`, and lets the read-back come. */
async function press(coor: number) {
  const { model } = liveModel(board(coor));
  await sendWithPlan(model, async () => null, command);
  model.live.value = view(board(coor, { notices: done }));
  return model;
}

const compared = (s: ReturnType<typeof board>) => boardZeroCheck(s as never, null, currentFile.peek()!.preview!.cutSystems).zero.state;

beforeEach(() => { open(cutting('G55')); });
afterEach(() => { currentFile.value = null; activeJobStore.value.value = null; });

it('a G55 file takes the zero set in G55, and Run says it matches', async () => {
  await press(2);
  expect(plan()).toEqual(point);
  expect(compared(board(2, { notices: done }))).toBe('match');
});

it('it is still the plan after the job, when M30 put the board back in G54', async () => {
  const model = await press(2);
  model.live.value = view(board(2, { notices: done, job: job({ phase: 'running', startedAt: 20 }) }));
  model.live.value = view(board(1, { notices: done }));
  expect(plan()).toEqual(point);
  expect(compared(board(1, { notices: done }))).toBe('match');
});

it.each([
  ['a G55 file, zeroed in G54', cutting('G55'), 1],
  ['a G54 file, zeroed in G55', cutting('G54'), 2],
  ['a file with two systems, zeroed in its second', 'G21 G90 G54\nG0 X0 Y0\nG1 X5 F600\nG55\nG1 X9\nM30\n', 2],
])('the plan stays as it was: %s', async (_name, text, coor) => {
  open(text);
  await press(coor);
  expect(plan()).toBeNull();
});

it('a file that names no system takes the zero of the board\'s, until the board changes to another', async () => {
  open(cutting(''));
  const model = await press(2);
  expect(plan()).toEqual(point);
  model.live.value = view(board(1, { notices: done }));
  expect(plan()).toBeNull();
});
