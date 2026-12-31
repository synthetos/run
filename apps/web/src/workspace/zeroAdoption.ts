import { batch, effect, signal } from '@preact/signals';
import { fileKey } from '../preview/gcodeList.ts';
import { currentFile } from './fileBridge.ts';
import { heldJob, keptAxes, XYZ, type Axes, type HeldZero } from './heldZero.ts';
import { activeJob, updateActiveJob, type Job } from './jobModel.ts';
import { jobUi, loadPlan, type JobUi, type ZeroPoint } from './jobUi.ts';
import type { LiveActions, LiveView, WorkspaceModel } from './model.ts';
import { offsetsView } from './motion.ts';
import { passStep } from './passedSteps.ts';
import { placementHome } from './switchEvidence.ts';

type Send = NonNullable<LiveActions['motion']>;
type Snapshot = NonNullable<JobUi['snapshot']>;
/** Where the held zero came from. It lives in this page only and ends with any of these. */
interface Source { readonly model: WorkspaceModel; readonly epoch: number; readonly bytes: Uint8Array | undefined }
interface Pin { readonly held: HeldZero; readonly source: Source; readonly plans: WeakMap<Job, Job> }
const pin = signal<Pin | null>(null);
const planAxes = new WeakMap<Job, Axes>();

function established(s: Snapshot | null): s is Snapshot {
  return s !== null && s.base !== 'NOT_CONNECTED' && placementHome(s) === 1 && s.overlays.length === 0;
}

/** G54 alone is in force. A running file may use other offsets; that is judged when it ends. */
function inG54(view: LiveView, ui: JobUi): boolean {
  if (ui.active) return true;
  const { system, temporaryInForce } = offsetsView(view);
  return (system === null || system === 'G54') && !temporaryInForce;
}

function sourceHolds({ model, epoch, bytes }: Source): boolean {
  const view = model.live.value;
  const ui = jobUi(view);
  return established(ui.snapshot) && ui.snapshot.epoch === epoch && currentFile.value?.bytes === bytes && inG54(view, ui);
}

/**
 * The job as it stands now: the one place that says where the stock is. While a work zero set on the board is held,
 * the stock and the plan are at that zero; otherwise this is the stored job. For showing and checking only:
 * an edit starts from the stored job (`updateActiveJob`), so the board's place is never saved.
 */
export function plannedJob(job: Job | null): Job | null {
  const pinned = pin.value;
  if (!pinned || job === null) return job;
  const known = pinned.plans.get(job);
  if (known) return known;
  const { held, plans } = pinned;
  const axes = keptAxes(held, job);
  const plan = axes.length ? heldJob(held, job, axes) : job;
  plans.set(job, plan);
  if (plan !== job && held.plans) planAxes.set(plan, axes);
  return plan;
}

/** The axes of this plan that were set on the board in Run, in X, Y, Z order. */
export function boardAxes(plan: Job): Axes {
  return planAxes.get(plan) ?? (plan.placement.zeroFrom === 'machine' ? XYZ : []);
}

/** A corner typed by the person wins over the board on its axis, even when it is the number already stored. */
export function typeCorner(axis: 'x' | 'y', change: (job: Job) => Job): void {
  batch(() => {
    const pinned = pin.peek();
    if (pinned) hold(pinned.source, pinned.held, pinned.held.axes.filter(other => other !== axis));
    updateActiveJob(change);
  });
}

interface RequestPlan { readonly job: Job; readonly source: Source; readonly axes: Axes; readonly key: string | null }

// Only Position and Offsets initiate adoption. Acceptance alone is insufficient.
export async function sendWithPlan(model: WorkspaceModel | null | undefined, send: Send, command: Parameters<Send>[0]) {
  const job = activeJob.peek();
  const file = currentFile.peek();
  const ui = jobUi(model?.live.peek() ?? null);
  const before = ui.snapshot;
  if (!model || command.op !== 'setZero' || ui.active || !job || !established(before)) return send(command);
  const result = await send(command);
  if (result !== null) return result;
  const axes = XYZ.filter(axis => command.axes.includes(axis));
  if (!axes.length) return result;
  waitForZero(before, { job, source: { model, epoch: before.epoch, bytes: file?.bytes }, axes, key: planKey(job, file) });
  return result;
}

function planKey(job: Job, file: typeof currentFile.value) {
  return job.file && file?.preview ? fileKey(file.name, file.bytes, file.preview.hash) : null;
}

function completed(change: Snapshot['notices']['change']): change is NonNullable<typeof change> & { workZero: ZeroPoint } {
  return change?.kind === 'done' && change.workZero !== undefined;
}

/** The requested axes the job still leaves alone while the read-back is on its way. */
function wanted({ job, axes }: RequestPlan): Axes {
  return keptAxes({ job, axes, point: { x: 0, y: 0, z: 0 }, saved: null, plans: false }, activeJob.value);
}

function waitForZero(before: Snapshot, request: RequestPlan) {
  const { source } = request;
  let settled = false;
  const previous = before.notices.change?.at;
  const timer = setTimeout(() => dispose(), 10000);
  const dispose = effect(() => {
    if (settled) return;
    const ui = jobUi(source.model.live.value);
    const current = !ui.active && sourceHolds(source) && wanted(request).length > 0;
    const change = ui.snapshot?.notices.change;
    if (current && (!change || change.at === previous || change.kind === 'pending')) return;
    settled = true;
    clearTimeout(timer);
    queueMicrotask(() => dispose());
    if (current && completed(change)) applyZero(request, change.workZero);
  });
}

function applyZero(request: RequestPlan, read: ZeroPoint) {
  const job = activeJob.peek();
  if (job === null) return;
  const { source, key } = request;
  const set = wanted(request);
  // Another axis may have been set before, or while this read-back was pending.
  const before = pin.peek()?.held;
  const kept = before ? keptAxes(before, job) : [];
  const point = { ...read };
  for (const axis of kept) if (before && !set.includes(axis)) point[axis] = before.point[axis];
  const axes = XYZ.filter(axis => set.includes(axis) || kept.includes(axis));
  // A zero saved for this file plans the axes not set here, from the first Zero that has the file's key.
  const saved = before?.plans && kept.length ? before.saved : key === null ? null : loadPlan(key);
  hold(source, { job, axes, point, saved, plans: key !== null }, axes);
  // One axis alone leaves the step to do.
  if (axes.length === XYZ.length) passStep(job, 'zero');
}

/** Holds the zero for `axes`, until its source ends or the person plans those axes again. What is dropped stays dropped. */
function hold(source: Source, zero: HeldZero, axes: Axes) {
  const next: Pin | null = axes.length ? { source, held: { ...zero, axes }, plans: new WeakMap() } : null;
  pin.value = next;
  if (!next) return;
  const dispose = effect(() => {
    const left = pin.value === next && sourceHolds(source) ? keptAxes(next.held, activeJob.value) : [];
    if (left.length === axes.length) return;
    if (pin.peek() === next) hold(source, next.held, left);
    queueMicrotask(() => dispose());
  });
}
