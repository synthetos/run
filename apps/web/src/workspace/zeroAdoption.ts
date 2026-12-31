import { batch, effect, signal } from '@preact/signals';
import { fileKey } from '../preview/gcodeList.ts';
import { currentFile } from './fileBridge.ts';
import { activeJob, datumPoint, plannedZero, setActiveJob, withoutBoardCorner, withSetup, type Job } from './jobModel.ts';
import { jobUi, loadPlan, type JobUi, type ZeroPoint } from './jobUi.ts';
import type { LiveActions, WorkspaceModel } from './model.ts';
import { placementHome } from './switchEvidence.ts';

type Send = NonNullable<LiveActions['motion']>;
type Snapshot = NonNullable<JobUi['snapshot']>;
type Axes = readonly (keyof ZeroPoint)[];
interface Held { placement: Job['placement']; axes: Axes }
type Pin = { job: Job; held: Held; plans: WeakMap<Job, Job> };
const pin = signal<Pin | null>(null);
const planAxes = new WeakMap<Job, Axes>();
const XYZ = ['x', 'y', 'z'] as const;

function established(s: Snapshot | null): s is Snapshot {
  return s !== null && s.base !== 'NOT_CONNECTED' && placementHome(s) === 1 && s.overlays.length === 0;
}

// Saving a draft to a project makes a new job object but shares its setup and placement.
// Any edit, reload or other tab makes new ones, so the held zero does not follow those.
function sameWork(a: Job, b: Job | null): b is Job {
  return b !== null && a.id === b.id && a.file?.hash === b.file?.hash && a.setup === b.setup && a.placement === b.placement;
}

// A session plan, never permission inherited from a saved project or another tab.
export function plannedJob(job: Job | null): Job | null {
  const pinned = pin.value;
  if (!pinned || !sameWork(pinned.job, job)) return job;
  const { held, plans } = pinned;
  const plan = plans.get(job) ?? { ...job, placement: held.placement };
  plans.set(job, plan);
  planAxes.set(plan, held.axes);
  return plan;
}

/** The axes of this plan that were set on the board in Run, in X, Y, Z order. */
export function boardAxes(plan: Job): Axes {
  return planAxes.get(plan) ?? (plan.placement.zeroFrom === 'machine' ? XYZ : []);
}

// Concurrent Zero requests share only revisions created by their own read-backs.
type Revision = { current: Job };
const revisions = new WeakMap<Job, Revision>();
interface RequestPlan { revision: Revision; bytes: Uint8Array | undefined; axes: Axes; key: string | null }

function alignedJob(job: Job, axes: Axes, point: ZeroPoint): Job {
  // The verified ofs reply and bed transform are in mm even under G20.
  const datum = datumPoint(job);
  const origin = job.setup.bed.toMachine;
  const stock = job.setup.stock;
  const position = { ...stock.position };
  const moved = (['x','y'] as const).filter(axis => {
    const by = point[axis] - origin[axis] - datum[axis];
    if (!axes.includes(axis) || Math.abs(by) < 1e-6) return false;
    position[axis] += by;
    return true;
  });
  if (!moved.length) return job;
  const next = withSetup(job, { stock: { ...stock, position } });
  const boardCorner = (['x','y'] as const).filter(axis => moved.includes(axis) || job.placement.boardCorner?.includes(axis));
  return { ...next, placement: { ...next.placement, boardCorner } };
}

function pinWorkZero(job: Job, axes: Axes, key: string, point: ZeroPoint): Held {
  // Another axis may have been adopted while this read-back was pending.
  const before = previousPlan(job, key);
  const plannedZero = {...before.point};
  for (const axis of axes) plannedZero[axis] = point[axis];
  const all = XYZ.filter(axis => axes.includes(axis) || before.axes.includes(axis));
  const { offset, ...rest } = withoutBoardCorner(before.placement, axes);
  // The stock point stays in view, with its shift, until the board has all three axes.
  const shift = offset && all.length < XYZ.length ? { offset } : {};
  return { axes: all, placement: { ...rest, ...shift, plannedZero, zeroFrom:'machine',
    datumFrom:{ kind:'user', hash: job.file?.hash ?? null } } };
}

function revisionOf(job: Job): Revision {
  const revision = revisions.get(job) ?? { current: job };
  revisions.set(job, revision);
  return revision;
}

// Only Position and Offsets initiate adoption. Acceptance alone is insufficient.
export async function sendWithPlan(model: WorkspaceModel | null | undefined, send: Send, command: Parameters<Send>[0]) {
  const job = activeJob.peek();
  const file = currentFile.peek();
  const ui = jobUi(model?.live.peek() ?? null);
  const before = ui.snapshot;
  if (!model || command.op !== 'setZero' || ui.active || !job || !established(before)) return send(command);
  const revision = revisionOf(job);
  const result = await send(command);
  if (result !== null) return result;
  const axes = (['x','y','z'] as const).filter(axis => command.axes.includes(axis));
  if (!axes.length) return result;
  const key = planKey(job, file);
  waitForZero(model, before, {revision, bytes:file?.bytes, axes, key});
  return result;
}

function planKey(job: Job, file: typeof currentFile.value) {
  return job.file && file?.preview ? fileKey(file.name, file.bytes, file.preview.hash) : null;
}

function previousPlan(job: Job, key: string): Held & { point: ZeroPoint } {
  const plan = plannedJob(job) ?? job;
  if (plan !== job) return { point: plannedZero(plan), axes: boardAxes(plan), placement: plan.placement };
  const saved = loadPlan(key);
  // A zero saved for this file is the person's own plan, wherever the board moved the corner.
  if (saved) return { point: saved, axes: [], placement: withoutBoardCorner(job.placement, XYZ) };
  return { point: plannedZero(job), axes: [], placement: job.placement };
}

function completed(change: Snapshot['notices']['change']): change is NonNullable<typeof change> & { workZero: ZeroPoint } {
  return change?.kind === 'done' && change.workZero !== undefined;
}

function waitForZero(model: WorkspaceModel, before: Snapshot, request: RequestPlan) {
  const {revision,bytes} = request;
  let settled = false;
  const previous = before.notices.change?.at;
  const timer = setTimeout(() => dispose(), 10000);
  const dispose = effect(() => {
    if (settled) return;
    const ui = jobUi(model.live.value);
    const s = ui.snapshot;
    const current = established(s) && s.epoch === before.epoch && !ui.active &&
      activeJob.value === revision.current && currentFile.value?.bytes === bytes;
    const change = s?.notices.change;
    if (current && (!change || change.at === previous || change.kind === 'pending')) return;
    settled = true;
    clearTimeout(timer);
    queueMicrotask(() => dispose());
    if (current && completed(change)) {
      applyZero(model, before.epoch, request, change.workZero);
    }
  });
}

function applyZero(model: WorkspaceModel, epoch: number, request: RequestPlan, point: ZeroPoint) {
  const { revision, bytes, axes, key } = request;
  const old = revision.current;
  const held = key && bytes ? pinWorkZero(old, axes, key, point) : null;
  const job = alignedJob(old, axes, point);
  batch(() => {
    if (job !== old) {
      revision.current = job;
      revisions.set(job, revision);
      setActiveJob(job);
    }
    if (held && bytes) holdPlan(model, epoch, bytes, { job, held, plans: new WeakMap() });
  });
}

function holdPlan(model: WorkspaceModel, epoch: number, bytes: Uint8Array, held: Pin) {
  pin.value = held;
  const dispose = effect(() => {
    const s = model.live.value.message?.snapshot ?? null;
    if (pin.value === held && sameWork(held.job, activeJob.value) && currentFile.value?.bytes === bytes &&
        established(s) && s.epoch === epoch) return;
    if (pin.peek() === held) pin.value = null;
    queueMicrotask(() => dispose());
  });
}
