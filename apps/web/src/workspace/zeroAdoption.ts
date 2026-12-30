import { effect, signal } from '@preact/signals';
import { currentFile } from './fileBridge.ts';
import { activeJob, type Job } from './jobModel.ts';
import { jobUi, type JobUi, type ZeroPoint } from './jobUi.ts';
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

function pinWorkZero(job: Job, point: ZeroPoint): Job {
  const { x,y,z } = point;
  const { offset: _offset, ...rest } = job.placement;
  return { ...job, placement: { ...rest, plannedZero:{ x,y,z }, zeroFrom:'machine',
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
  waitForZero(model, before, job, file.bytes);
  return result;
}

function completed(change: Snapshot['notices']['change']): change is NonNullable<typeof change> & { workZero: ZeroPoint } {
  return change?.kind === 'done' && change.workZero !== undefined;
}

function waitForZero(model: WorkspaceModel, before: Snapshot, job: Job, bytes: Uint8Array) {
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
      holdPlan(model, before.epoch, bytes, { job, plan:pinWorkZero(job, change.workZero) });
    }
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
