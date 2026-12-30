import { batch, effect, signal } from '@preact/signals';
import { fileKey } from '../preview/gcodeList.ts';
import { currentFile } from './fileBridge.ts';
import { activeJob, datumPoint, plannedZero, setActiveJob, withSetup, type Job } from './jobModel.ts';
import { jobUi, loadPlan, type JobUi, type ZeroPoint } from './jobUi.ts';
import type { LiveActions, WorkspaceModel } from './model.ts';
import { placementHome } from './switchEvidence.ts';

type Send = NonNullable<LiveActions['motion']>;
type Snapshot = NonNullable<JobUi['snapshot']>;
type Pin = { job: Job; plan: Job };
const pin = signal<Pin | null>(null);

function established(s: Snapshot | null): s is Snapshot {
  return s !== null && s.base !== 'NOT_CONNECTED' && placementHome(s) === 1 && s.overlays.length === 0;
}

// A session plan, never permission inherited from a saved project or another tab.
export function plannedJob(job: Job | null): Job | null {
  const held = pin.value;
  return held && held.job === job ? held.plan : job;
}

type Axes = readonly (keyof ZeroPoint)[];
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
  for (const axis of ['x','y'] as const) {
    if (axes.includes(axis)) position[axis] += point[axis] - origin[axis] - datum[axis];
  }
  return position.x === stock.position.x && position.y === stock.position.y
    ? job : withSetup(job, { stock: { ...stock, position } });
}

function pinWorkZero(job: Job, axes: Axes, key: string, point: ZeroPoint): Job {
  // Another axis may have been adopted while this read-back was pending.
  const updated = {...previousPoint(job, key)};
  for (const axis of axes) updated[axis] = point[axis];
  const { offset: _offset, ...rest } = job.placement;
  return { ...job, placement: { ...rest, plannedZero:updated, zeroFrom:'machine',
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

function previousPoint(job: Job, key: string) {
  const held = plannedJob(job);
  if (held && held !== job) return plannedZero(held);
  return loadPlan(key) ?? plannedZero(job);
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
  const plan = key && bytes ? pinWorkZero(old, axes, key, point) : null;
  const job = alignedJob(old, axes, point);
  batch(() => {
    if (job !== old) {
      revision.current = job;
      revisions.set(job, revision);
      setActiveJob(job);
    }
    if (plan && bytes) holdPlan(model, epoch, bytes, { job, plan: { ...job, placement: plan.placement } });
  });
}

function holdPlan(model: WorkspaceModel, epoch: number, bytes: Uint8Array, held: Pin) {
  pin.value = held;
  const dispose = effect(() => {
    const s = model.live.value.message?.snapshot ?? null;
    if (pin.value === held && activeJob.value === held.job && currentFile.value?.bytes === bytes &&
        established(s) && s.epoch === epoch) return;
    if (pin.peek() === held) pin.value = null;
    queueMicrotask(() => dispose());
  });
}
