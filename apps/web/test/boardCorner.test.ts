/**
 * A work zero set in Run moves the stock corner on the axes that were set. The saved job says so, so a later
 * session does not take yesterday's board zero for a plan (C31), and the held plan knows which axes were set.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fileKey } from '../src/preview/gcodeList.ts';
import { withTypedCorner } from '../src/workspace/cornerPosition.ts';
import { currentFile, type OpenFile } from '../src/workspace/fileBridge.ts';
import { activeJob, activeJobStore, isJob, plannedZero, reviseJob, SEED_JOB, withDatum, withSetup, type Job } from '../src/workspace/jobModel.ts';
import { savePlan } from '../src/workspace/jobUi.ts';
import { savedDraft } from '../src/workspace/projectDraft.ts';
import { boardAxes, plannedJob, sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import { runZeroCheck, setupPlan } from '../src/workspace/zeroPlan.ts';
import { liveModel, snap, view } from './jobFixtures.ts';

const file = { projectId: null, fileId: null, name: 'work.nc', size: 10, hash: 'a'.repeat(64) };
const clock = { now: () => new Date(0), newId: () => 'new' };
// Z is where the setup plans it, so only X and Y can make the difference.
const point = { x: 3, y: 4, z: plannedZero(SEED_JOB).z };
type Axis = keyof typeof point;

let at = 10;
async function setZero(...axes: Axis[]) {
  const { model } = liveModel(snap({ missingSwitchAxes: [] }));
  await sendWithPlan(model, async () => null, { op: 'setZero', axes });
  model.live.value = view(snap({ missingSwitchAxes: [], notices: { change: { kind: 'done', at: ++at, workZero: point } } }));
  return model;
}

const check = () => runZeroCheck(point, null, setupPlan(plannedJob(activeJob.peek())!, point), true);
const marks = () => activeJob.peek()?.placement.boardCorner;

/** The job as a later page load reads it: no held plan, only what was saved. */
function reload(change: (job: Job) => Job = job => job) {
  const saved: unknown = JSON.parse(JSON.stringify(change(activeJob.peek()!)));
  expect(isJob(saved)).toBe(true);
  activeJobStore.value.value = saved as Job;
}

beforeEach(() => {
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  currentFile.value = { name: file.name, bytes: new Uint8Array(10), preview: { hash: file.hash, bytes: new Uint8Array(10) } } as OpenFile;
});
afterEach(() => {
  vi.unstubAllGlobals();
  currentFile.value = null;
  activeJobStore.value.value = null;
});

it('asks C31 again after a reload when X and Y came from the board', async () => {
  await setZero('x', 'y', 'z');
  expect(check().state).toBe('match');
  expect(marks()).toEqual(['x', 'y']);
  reload();
  expect(plannedZero(activeJob.peek()!)).toEqual(point);
  expect(check()).toMatchObject({ state: 'differs', source: 'none', planText: 'none recorded' });
});

it('asks in a new connection of the same page', async () => {
  const model = await setZero('x', 'y', 'z');
  model.live.value = view(snap({ missingSwitchAxes: [], epoch: 2 }));
  expect(check().state).toBe('differs');
});

it('asks until every marked axis is set again', async () => {
  await setZero('x', 'y');
  reload();
  await setZero('z');
  expect(check().state).toBe('differs');
  await setZero('x');
  expect(check().state).toBe('differs');
  await setZero('y');
  expect(check().state).toBe('match');
});

it('marks only the axes the board moved, and none when the corner was already there', async () => {
  await setZero('x');
  expect(marks()).toEqual(['x']);
  await setZero('z');
  expect(marks()).toEqual(['x']);
  const typed = withTypedCorner(reviseJob(SEED_JOB, { file }), point);
  activeJobStore.value.value = typed;
  await setZero('x', 'y');
  expect(marks()).toBeUndefined();
  reload();
  expect(check().state).toBe('match');
});

it('clears an axis when its corner is typed, and both when another point is picked', async () => {
  await setZero('x', 'y');
  const moved = activeJob.peek()!;
  expect(withTypedCorner(moved, { x: point.x }).placement.boardCorner).toEqual(['y']);
  expect(withTypedCorner(moved, { x: point.x, y: point.y }).placement).not.toHaveProperty('boardCorner');
  expect(withDatum(moved, { corner: 'center', height: 'top' }).placement).not.toHaveProperty('boardCorner');
  reload(job => withTypedCorner(job, point));
  expect(check().state).toBe('match');
});

it('keeps the mark through edits that do not place the corner', async () => {
  await setZero('x', 'y');
  const moved = activeJob.peek()!;
  const { datum } = moved.placement;
  const kept = [
    withSetup(moved, { stock: { ...moved.setup.stock, thickness: 9 } }),
    withDatum(moved, datum),
    withDatum(moved, { corner: 'center', height: 'top' }, clock, 'file'),
    savedDraft(moved, file, { projectId: 'p', fileId: 'f' }, clock),
  ];
  for (const job of kept) expect(job.placement.boardCorner).toEqual(['x', 'y']);
});

it('a work zero saved for the file is the person’s own plan', async () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) });
  await setZero('x', 'y');
  reload();
  expect(savePlan(fileKey(file.name, currentFile.peek()!.bytes, file.hash), point)).toBe(true);
  await setZero('z');
  expect(check().state).toBe('match');
});

it('the held plan records the axes set in Run, in X Y Z order', async () => {
  const axes = () => boardAxes(plannedJob(activeJob.peek())!);
  expect(axes()).toEqual([]);
  await setZero('z');
  expect(axes()).toEqual(['z']);
  await setZero('x');
  expect(axes()).toEqual(['x', 'z']);
  await setZero('y');
  expect(axes()).toEqual(['x', 'y', 'z']);
});

it('keeps the shift of the stock point until all three axes are set', async () => {
  const job = activeJob.peek()!;
  activeJobStore.value.value = reviseJob(job, { placement: { ...job.placement, offset: { x: 7, y: 8 } } });
  await setZero('z');
  expect(plannedJob(activeJob.peek())!.placement.offset).toEqual({ x: 7, y: 8 });
  await setZero('x', 'y');
  expect(plannedJob(activeJob.peek())!.placement).not.toHaveProperty('offset');
});

it('saving the job into a project keeps the held zero, another placement or file does not', async () => {
  await setZero('x', 'y', 'z');
  const job = activeJob.peek()!;
  const saved = savedDraft(job, file, { projectId: 'p', fileId: 'f' }, clock);
  activeJobStore.value.value = saved;
  expect(check().state).toBe('match');
  const plan = plannedJob(saved)!;
  expect(plan).toMatchObject({ projectId: 'p', revision: saved.revision });
  expect(plannedJob(saved)).toBe(plan);
  expect(boardAxes(plan)).toEqual(['x', 'y', 'z']);
  for (const other of [{ ...saved, id: 'other' }, { ...saved, file: { ...file, hash: 'b'.repeat(64) } },
    { ...saved, placement: { ...saved.placement } }, { ...saved, setup: { ...saved.setup } }]) {
    expect(plannedJob(other)).toBe(other);
  }
});
