import { effect, signal } from '@preact/signals';
import { fileKey } from '../preview/gcodeList.ts';
import { currentFile } from './fileBridge.ts';
import { activeJob, plannedZero, type Job } from './jobModel.ts';
import { jobUi, loadPlan, type JobUi, type ZeroPoint } from './jobUi.ts';
import type { LiveActions, WorkspaceModel } from './model.ts';
import { passStep } from './passedSteps.ts';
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

interface RequestPlan { job: Job; bytes: Uint8Array; axes: readonly (keyof ZeroPoint)[]; key: string }

function pinWorkZero({job, axes, key}: RequestPlan, point: ZeroPoint): Job {
  // Another axis may have been adopted while this read-back was pending.
  const updated = {...previousPoint(job, key)};
  for (const axis of axes) updated[axis] = point[axis];
  const { offset: _offset, ...rest } = job.placement;
  return { ...job, placement: { ...rest, plannedZero:updated, zeroFrom:'machine',
    datumFrom:{ kind:'user', hash: job.file?.hash ?? null } } };
}

// Only Position and Offsets initiate adoption. Acceptance alone is insufficient.
export async function sendWithPlan(model: WorkspaceModel | null | undefined, send: Send, command: Parameters<Send>[0]) {
  const job = activeJob.peek();
  const file = currentFile.peek();
  const ui = jobUi(model?.live.peek() ?? null);
  const before = ui.snapshot;
  const result = await send(command);
  if (result !== null || !model || command.op !== 'setZero' || ui.active || !job?.file || !file?.preview || !established(before)) return result;
  const axes = (['x','y','z'] as const).filter(axis => command.axes.includes(axis));
  if (!axes.length) return result;
  const key = fileKey(file.name, file.bytes, file.preview.hash);
  waitForZero(model, before, {job, bytes:file.bytes, axes, key});
  return result;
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
  const {job,bytes} = request;
  let settled = false;
  const previous = before.notices.change?.at;
  const timer = setTimeout(() => dispose(), 10000);
  const dispose = effect(() => {
    if (settled) return;
    const ui = jobUi(model.live.value);
    const s = ui.snapshot;
    const current = established(s) && s.epoch === before.epoch && !ui.active &&
      activeJob.value === job && currentFile.value?.bytes === bytes;
    const change = s?.notices.change;
    if (current && (!change || change.at === previous || change.kind === 'pending')) return;
    settled = true;
    clearTimeout(timer);
    queueMicrotask(() => dispose());
    if (current && completed(change)) {
      holdPlan(model, before.epoch, bytes, { job, plan:pinWorkZero(request, change.workZero) });
    }
  });
}

function holdPlan(model: WorkspaceModel, epoch: number, bytes: Uint8Array, held: Pin) {
  pin.value = held;
  passStep(held.job, 'zero');
  const dispose = effect(() => {
    const s = model.live.value.message?.snapshot ?? null;
    if (pin.value === held && activeJob.value === held.job && currentFile.value?.bytes === bytes &&
        established(s) && s.epoch === epoch) return;
    if (pin.peek() === held) pin.value = null;
    queueMicrotask(() => dispose());
  });
}
