/**
 * A work zero set in Run places the stock in this session only. The stored job keeps the corner the person typed, so a
 * reload, another job or an older reader never takes a board zero for a plan (C31).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileKey } from '../src/preview/gcodeList.ts';
import { stockCorner, stockWithCorner } from '../src/workspace/cornerPosition.ts';
import { currentFile, type OpenFile } from '../src/workspace/fileBridge.ts';
import { activeJob, activeJobStore, datumPoint, illustrativeClamps, isJob, plannedZero, reviseJob, SEED_JOB, setActiveJob, updateActiveJob, withDatum, withSetup, type Job } from '../src/workspace/jobModel.ts';
import { savePlan } from '../src/workspace/jobUi.ts';
import { savedDraft } from '../src/workspace/projectDraft.ts';
import { boardAxes, plannedJob, sendWithPlan, typeCorner } from '../src/workspace/zeroAdoption.ts';
import { runZeroCheck, setupPlan } from '../src/workspace/zeroPlan.ts';
import { job as running, liveModel, snap, view } from './jobFixtures.ts';

const file = { projectId: null, fileId: null, name: 'work.nc', size: 10, hash: 'a'.repeat(64) };
const clock = { now: () => new Date(0), newId: () => 'new' };
// Z is where the setup plans it, so only X and Y can make the difference.
const point = { x: 3, y: 4, z: plannedZero(SEED_JOB).z };
type Axis = keyof typeof point;
type Model = ReturnType<typeof liveModel>['model'];

let at = 10;
const ready = (extra: Record<string, unknown> = {}) => view(snap({ missingSwitchAxes: [], ...extra }));
async function setZero(axes: readonly Axis[], model: Model = liveModel(snap({ missingSwitchAxes: [] })).model) {
  await sendWithPlan(model, async () => null, { op: 'setZero', axes });
  model.live.value = ready({ notices: { change: { kind: 'done', at: ++at, workZero: point } } });
  return model;
}
const ALL = ['x', 'y', 'z'] as const;

const stored = () => activeJob.peek()!;
const shown = () => plannedJob(stored())!;
const held = () => boardAxes(shown());
const check = () => runZeroCheck(point, null, setupPlan(shown(), point), true);
const onBoard = (job: Job) => ({ x: datumPoint(job).x + job.setup.bed.toMachine.x, y: datumPoint(job).y + job.setup.bed.toMachine.y });
const typed = (job: Job, corner: { x?: number; y?: number }) => withSetup(job, { stock: stockWithCorner(job.setup.stock, corner) });

/** What a later page load, or an older build, reads: only the stored record. */
function reload() {
  const saved: unknown = JSON.parse(JSON.stringify(stored()));
  expect(isJob(saved)).toBe(true);
  currentFile.value = { ...currentFile.peek()!, bytes: new Uint8Array(10) };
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

describe('the stored job', () => {
  it('is the same record after a Zero; only the shown job is at the board’s zero', async () => {
    const before = stored();
    await setZero(ALL);
    expect(stored()).toBe(before);
    expect(onBoard(shown())).toEqual({ x: point.x, y: point.y });
    expect(shown().revision).toBe(before.revision);
    expect(plannedJob(before)).toBe(shown());
    expect(check().state).toBe('match');
  });

  it('is asked about (C31) after a reload, also when the corner was changed and changed back', async () => {
    await setZero(ALL);
    const { corner, height } = stored().placement.datum;
    updateActiveJob(j => withDatum(j, { corner: 'center', height }));
    updateActiveJob(j => withDatum(j, { corner, height }));
    reload();
    expect(stored().setup.stock.position).toEqual(SEED_JOB.setup.stock.position);
    expect(check().state).toBe('differs');
  });

  it('gives a project and another job the typed stock', async () => {
    await setZero(ALL);
    // "Use the stock from Setup" copies the stored stock.
    const project = structuredClone(stored().setup.stock);
    expect(project.position).toEqual(SEED_JOB.setup.stock.position);
    const other = withSetup(reviseJob({ ...SEED_JOB, id: 'other' }, { file }), { stock: project });
    setActiveJob(other);
    expect(shown()).toBe(other);
    expect(check().state).toBe('differs');
  });

  it('keeps the held zero when it is saved into a project in the same session', async () => {
    await setZero(ALL);
    const saved = savedDraft(stored(), file, { projectId: 'p', fileId: 'f' }, clock);
    expect(saved.setup.stock.position).toEqual(SEED_JOB.setup.stock.position);
    expect(saved.placement.plannedZero).toBeNull();
    activeJobStore.value.value = saved;
    expect(check().state).toBe('match');
    expect(shown()).toMatchObject({ projectId: 'p', revision: saved.revision });
    expect(held()).toEqual(ALL);
  });
});

describe('the held axes', () => {
  it('are recorded in X Y Z order and place the stock one at a time', async () => {
    expect(held()).toEqual([]);
    await setZero(['z']);
    expect(held()).toEqual(['z']);
    expect(shown().setup.stock.position).toEqual(SEED_JOB.setup.stock.position);
    await setZero(['x']);
    expect(held()).toEqual(['x', 'z']);
    expect(shown().setup.stock.position.y).toBe(SEED_JOB.setup.stock.position.y);
    expect(check().state).toBe('differs');
    await setZero(['y']);
    expect(held()).toEqual(ALL);
    expect(check().state).toBe('match');
  });

  it('keep the shift of the stock point until all three are set', async () => {
    updateActiveJob(j => reviseJob(j, { placement: { ...j.placement, offset: { x: 7, y: 8 } } }));
    await setZero(['z']);
    expect(shown().placement.offset).toEqual({ x: 7, y: 8 });
    await setZero(['x', 'y']);
    expect(shown().placement).not.toHaveProperty('offset');
    expect(stored().placement.offset).toEqual({ x: 7, y: 8 });
  });

  it('leave the other axes to the zero saved for the file', async () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) });
    expect(savePlan(fileKey(file.name, currentFile.peek()!.bytes, file.hash), point)).toBe(true);
    await setZero(['z']);
    expect(check().state).toBe('match');
  });

  it('move the drawn toe clamps with the stock', async () => {
    updateActiveJob(j => withSetup(j, { clamps: illustrativeClamps(j.setup.stock) }));
    const before = stored().setup.clamps;
    await setZero(ALL);
    expect(shown().setup.clamps).toEqual(illustrativeClamps(shown().setup.stock));
    expect(stored().setup.clamps).toBe(before);
  });
});

describe('an edit', () => {
  const stock = (patch: Partial<Job['setup']['stock']>) => (j: Job) => withSetup(j, { stock: { ...j.setup.stock, ...patch } });
  it.each<[string, (j: Job) => Job]>([
    ['material', j => withSetup(j, { stock: { ...j.setup.stock, materialRef: { ...j.setup.stock.materialRef, id: 'builtin.hardwood' } } })],
    ['tools', j => withSetup(j, { tools: [{ id: 't', version: 1, name: 'Cutter', number: 1 }] })],
    ['references', j => withSetup(j, { references: [{ fileId: 'r', name: 'notes.txt', hash: 'h' }] })],
    ['name', j => reviseJob(j, { name: 'Sign' })],
    ['the same corner', j => withDatum(j, j.placement.datum)],
  ])('of %s keeps the zero', async (_name, change) => {
    await setZero(ALL);
    updateActiveJob(change);
    expect(held()).toEqual(ALL);
    expect(check().state).toBe('match');
    expect(stored().setup.stock.position).toEqual(SEED_JOB.setup.stock.position);
  });

  it.each<[string, (j: Job) => Job]>([
    ['width', stock({ width: 77 })],
    ['depth', stock({ depth: 77 })],
    ['thickness', stock({ thickness: 9 })],
    ['shape', stock({ shape: 'round', diameter: 80 })],
    ['file', j => reviseJob(j, { file: { ...file, hash: 'b'.repeat(64) } })],
    ['machine', j => reviseJob(j, { machine: { id: 'm', revision: 1, name: 'Mill' } })],
    ['bed', j => withSetup(j, { bed: { ...j.setup.bed, toMachine: { ...j.setup.bed.toMachine, x: 1 } } })],
    ['clamps', j => withSetup(j, { clamps: [{ kind: 'strap', x: 1, y: 2, w: 3, d: 4, h: 5 }] })],
  ])('of %s drops it, also when the edit is undone', async (_name, change) => {
    await setZero(ALL);
    const before = stored();
    updateActiveJob(change);
    expect(shown()).toBe(stored());
    activeJobStore.value.value = before;
    expect(shown()).toBe(before);
  });

  it('of the corner drops X and Y, of the height drops Z', async () => {
    await setZero(ALL);
    updateActiveJob(j => withDatum(j, { corner: 'center', height: 'top' }));
    expect(held()).toEqual(['z']);
    await setZero(ALL);
    updateActiveJob(j => withDatum(j, { ...j.placement.datum, height: 'bottom' }));
    expect(held()).toEqual(['x', 'y']);
  });

  it('of a typed corner wins on its own axis, also with the number already stored', async () => {
    await setZero(ALL);
    typeCorner('x', j => typed(j, { x: 100 }));
    expect(held()).toEqual(['y', 'z']);
    expect(stockCorner(shown().setup.stock).x).toBe(100);
    expect(onBoard(shown()).y).toBeCloseTo(point.y);
    const { y } = stockCorner(stored().setup.stock);
    typeCorner('y', j => typed(j, { y }));
    expect(held()).toEqual(['z']);
    expect(stockCorner(shown().setup.stock)).toEqual({ x: 100, y });
  });

  it('of the plan while a Zero is on its way leaves that axis as typed', async () => {
    const { model } = liveModel(snap({ missingSwitchAxes: [] }));
    await sendWithPlan(model, async () => null, { op: 'setZero', axes: ['x', 'z'] });
    updateActiveJob(j => typed(j, { x: 100 }));
    model.live.value = ready({ notices: { change: { kind: 'done', at: ++at, workZero: point } } });
    expect(held()).toEqual(['z']);
    expect(stockCorner(shown().setup.stock).x).toBe(100);
  });
});

describe('the board', () => {
  const g92 = (x: number) => ({ values: { g92: { value: { x, y: 0, z: 0 }, status: 0, at: 0 } } });
  const system = (coor: number) => ({ live: { ...snap().live, coor } });

  it.each<[string, Record<string, unknown>]>([
    ['another connection', { epoch: 2 }],
    ['a G92', g92(5)],
    ['another coordinate system', system(2)],
    ['lost trust', { overlays: ['UNKNOWN'] }],
  ])('%s ends the held zero for good', async (_name, change) => {
    const model = await setZero(ALL);
    model.live.value = ready(change);
    expect(shown()).toBe(stored());
    expect(check().state).toBe('differs');
    model.live.value = ready();
    expect(shown()).toBe(stored());
  });

  it('G54 with a cleared G92 keeps it', async () => {
    const model = await setZero(ALL);
    model.live.value = ready({ ...g92(0), ...system(1) });
    expect(held()).toEqual(ALL);
  });

  it('an offset used by a running file is judged when the file ends', async () => {
    const model = await setZero(ALL);
    model.live.value = ready({ ...system(2), job: running({ phase: 'running', startedAt: 2 }) });
    expect(held()).toEqual(ALL);
    model.live.value = ready(system(2));
    expect(held()).toEqual([]);
  });

  it.each(['setPosition', 'tempOffset'] as const)('%s moves nothing', async op => {
    const { model } = liveModel(snap({ missingSwitchAxes: [] }));
    await sendWithPlan(model, async () => null, { op, axes: ['x', 'y'] });
    model.live.value = ready({ notices: { change: { kind: 'done', at: ++at, workZero: point } } });
    expect(shown()).toBe(stored());
  });

  it('a new Zero replaces the old one', async () => {
    const model = await setZero(ALL);
    await sendWithPlan(model, async () => null, { op: 'setZero', axes: ['x'] });
    model.live.value = ready({ notices: { change: { kind: 'done', at: ++at, workZero: { ...point, x: 40, y: 90 } } } });
    expect(onBoard(shown())).toEqual({ x: 40, y: point.y });
    expect(held()).toEqual(ALL);
  });

  it('without a file places the stock, and opening a file ends it', async () => {
    const open = currentFile.peek();
    currentFile.value = null;
    updateActiveJob(j => reviseJob(j, { file: null }));
    await setZero(ALL);
    expect(onBoard(shown())).toEqual({ x: point.x, y: point.y });
    expect(held()).toEqual([]);
    currentFile.value = open;
    updateActiveJob(j => reviseJob(j, { file }));
    expect(shown()).toBe(stored());
    expect(check().state).toBe('differs');
  });
});
