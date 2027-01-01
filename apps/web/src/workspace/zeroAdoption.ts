import { batch, computed, effect, signal } from '@preact/signals';
import { fileKey } from '../preview/gcodeList.ts';
import { zeroedHere } from './cutZero.ts';
import { currentFile } from './fileBridge.ts';
import { heldJob, keptAxes, XYZ, type Axes, type HeldZero } from './heldZero.ts';
import { activeJob, updateActiveJob, type Job } from './jobModel.ts';
import { jobUi, loadPlan, type JobUi, type ZeroPoint } from './jobUi.ts';
import type { LiveActions, LiveView, WorkspaceModel } from './model.ts';
import { offsetsView } from './motion.ts';
import { placementHome } from './switchEvidence.ts';

type Send = NonNullable<LiveActions['motion']>;
type Snapshot = NonNullable<JobUi['snapshot']>;
/** Where the held zero came from, with the board's system then. It lives in this page only and ends with any of these. */
interface Source { readonly model: WorkspaceModel; readonly epoch: number; readonly bytes: Uint8Array | undefined; readonly system: string | null }
interface Pin { readonly held: HeldZero; readonly source: Source; readonly plans: WeakMap<Job, Job> }
const pin = signal<Pin | null>(null);
const planAxes = new WeakMap<Job, Axes>();

function trusted(s: Snapshot | null): s is Snapshot {
  return s !== null && s.base !== 'NOT_CONNECTED' && s.overlays.length === 0;
}

function established(s: Snapshot | null): s is Snapshot {
  return trusted(s) && placementHome(s) === 1;
}

/** No G92 is in force. A running file may use other offsets; that is judged when it ends. */
function savedAlone(view: LiveView, ui: JobUi): boolean {
  return ui.active || !offsetsView(view).temporaryInForce;
}

/**
 * The zero was set in the system the open file cuts in. A file that names one keeps it, whatever system the board is
 * in: M30 takes the board back to G54. For a file that names none, the board has to stay in the system it was set in.
 * With more than one system, or without a file, only G54 is taken.
 */
function inFileSystem({ system }: Source, view: LiveView, ui: JobUi): boolean {
  const set = system ?? 'G54';
  const [cuts, ...more] = currentFile.value?.preview?.cutSystems?.systems ?? [];
  if (cuts !== undefined && cuts !== 'board' && more.length === 0) return set === cuts;
  const now = offsetsView(view).system;
  return ui.active || ((now === null || now === set) && (cuts === 'board' && more.length === 0 || set === 'G54'));
}

/** The same connection and file, with a position that is not in doubt. */
function sameSource({ model, epoch, bytes }: Source): boolean {
  const view = model.live.value;
  const ui = jobUi(view);
  return trusted(ui.snapshot) && ui.snapshot.epoch === epoch && currentFile.value?.bytes === bytes && savedAlone(view, ui);
}

function sourceHolds(source: Source): boolean {
  const view = source.model.live.value;
  const ui = jobUi(view);
  return sameSource(source) && established(ui.snapshot) && view !== null && inFileSystem(source, view, ui);
}

/** The axes zeroed in Run for this job. A board that was never homed keeps them too: its zero cannot be compared with the plan. */
interface Press { readonly source: Source; readonly job: Job; readonly axes: Axes }
const pressed = signal<Press | null>(null);

/** The axes pressed for the work as it is now. Whether the board has them is `zeroedHere`'s to say. */
function pressedAxes({ source, job, axes }: Press): Axes {
  if (!sameSource(source)) return [];
  return keptAxes({ job, axes, point: { x: 0, y: 0, z: 0 }, saved: null, plans: false }, activeJob.value);
}

function recordPress(source: Source, job: Job, axes: Axes, earlier: Axes): void {
  pressed.value = { source, job, axes: XYZ.filter(axis => axes.includes(axis) || earlier.includes(axis)) };
}

/**
 * X, Y and Z were all zeroed in Run, in the system the file cuts in, each read back, and the board still has them
 * (cutZero.ts zeroedHere): 'here' while the tool still stands there. Null until then, and once any of it ends.
 */
export const zeroPress = computed<'here' | 'away' | null>(() => {
  const press = pressed.value;
  if (press === null || pressedAxes(press).length < XYZ.length) return null;
  const message = press.source.model.live.value.message;
  if (!zeroedHere(message?.snapshot ?? null, currentFile.value?.preview?.cutSystems)) return null;
  const shown = message?.dro.axes ?? [];
  return XYZ.every(axis => Math.abs(shown.find(d => d.axis === axis)?.work ?? NaN) < 0.0005) ? 'here' : 'away';
});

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
  if (!model || command.op !== 'setZero' || ui.active || !job || !trusted(before)) return send(command);
  const earlier = pressed.peek() ? pressedAxes(pressed.peek()!) : [];
  // The system of the press: another tab can change it before the answer is there.
  const { system } = offsetsView(model.live.peek());
  const result = await send(command);
  if (result !== null) return result;
  const axes = XYZ.filter(axis => command.axes.includes(axis));
  if (!axes.length) return result;
  const source = { model, epoch: before.epoch, bytes: file?.bytes, system };
  recordPress(source, job, axes, earlier);
  if (established(before)) waitForZero(before, { job, source, axes, key: planKey(job, file) });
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
