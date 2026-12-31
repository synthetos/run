/**
 * A work zero set on the board in this session, laid over the job. The stored job keeps the corner the person typed;
 * the stock's place at the board's zero is worked out here each time and is never written back.
 */
import { clampsAreIllustrative, datumPoint, plannedZero, withSetup, type Job } from './jobModel.ts';
import type { ZeroPoint } from './jobUi.ts';

type Axis = keyof ZeroPoint;
export type Axes = readonly Axis[];
export const XYZ = ['x', 'y', 'z'] as const;

export interface HeldZero {
  /** The job as it was typed when these axes were set. */
  readonly job: Job;
  /** The axes set on the board, in X, Y, Z order, and where the board read them back. */
  readonly axes: Axes;
  readonly point: ZeroPoint;
  /** The zero saved for this file, which plans the other axes; null when the stock point does. */
  readonly saved: ZeroPoint | null;
  /** False with no file open: the stock is placed, but there is nothing to plan. */
  readonly plans: boolean;
}

/** What the zero was set for. Material, tools, notes and names are not part of it. */
function work({ id, file, machine, setup }: Job): string {
  const { width, depth, thickness, toMachine, outline } = setup.bed;
  const { shape, diameter, ...stock } = setup.stock;
  return JSON.stringify([id, file?.hash, machine?.id, [width, depth, thickness, toMachine, outline],
    [shape, stock.width, stock.depth, diameter, stock.thickness], setup.stockOutline, setup.fixture,
    // The drawn toe clamps follow the stock's corner; they are not a change of their own.
    clampsAreIllustrative(setup.clamps) ? 'toes' : setup.clamps]);
}

/** What the person planned for one axis: the typed corner with its point and shift, or the height with its depth. */
function planned({ setup, placement }: Job, axis: Axis): string {
  const { datum, offset, plannedZero: point } = placement;
  const place = axis === 'z' ? datum.height : [setup.stock.position[axis], datum.corner];
  return JSON.stringify([place, offset?.[axis] ?? 0, point?.[axis] ?? null]);
}

/** The held axes this job still leaves alone. Other work keeps none; a changed plan loses its own axis. */
export function keptAxes(held: HeldZero, job: Job | null): Axes {
  if (job === held.job) return held.axes;
  if (job === null || work(job) !== work(held.job)) return [];
  return held.axes.filter(axis => planned(job, axis) === planned(held.job, axis));
}

/** The job with its stock where the datum meets `point` on these axes. The revision stays: nothing was edited. */
function alignedJob(job: Job, axes: Axes, point: ZeroPoint): Job {
  // The verified ofs reply and bed transform are in mm even under G20.
  const datum = datumPoint(job);
  const origin = job.setup.bed.toMachine;
  const stock = job.setup.stock;
  const position = { ...stock.position };
  for (const axis of ['x', 'y'] as const) {
    if (axes.includes(axis)) position[axis] += point[axis] - origin[axis] - datum[axis];
  }
  const { setup } = withSetup(job, { stock: { ...stock, position } });
  return { ...job, setup };
}

/** The job as the board has it: the stock at the held zero, and that zero as the plan for the axes that were set. */
export function heldJob(held: HeldZero, job: Job, axes: Axes): Job {
  const next = alignedJob(job, axes, held.point);
  if (!held.plans) return next;
  const point = { ...(held.saved ?? plannedZero(job)) };
  for (const axis of axes) point[axis] = held.point[axis];
  const { offset, ...rest } = job.placement;
  // The stock point stays in view, with its shift, until the board has all three axes.
  const shift = offset && axes.length < XYZ.length ? { offset } : {};
  return { ...next, placement: { ...rest, ...shift, plannedZero: point, zeroFrom: 'machine',
    datumFrom: { kind: 'user', hash: job.file?.hash ?? null } } };
}
