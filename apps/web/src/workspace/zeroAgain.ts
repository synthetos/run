/**
 * After a restart, or a position in doubt, the saved work zeros stand somewhere else until each is set again. The
 * machine session keeps them, by system and axis, and refuses Start and Go to zero by them (packages/machine
 * zeroBlock.ts). The page shows its reason and where to go; nothing is decided here.
 */
import type { CutSystems } from '@synthetos/gcode';
import type { MotionAxis } from '../machine-worker/rpc.ts';
import { activeCode } from './cutZero.ts';
import type { JobUi } from './jobUi.ts';
import { jobStep } from './jobWorkflow.ts';
import { axesText } from './motion.ts';

const XYZ = ['x', 'y', 'z'] as const;
/** The session's reason, with the systems (1 = G54) and the axes it is about. */
export type ZeroBlock = NonNullable<NonNullable<JobUi['snapshot']>['positionCount']['start']>;

/** Why the open file cannot start, or null. A check of another file says nothing about it, and a job that runs is past it. */
export function zeroAgain(ui: Pick<JobUi, 'snapshot' | 'job' | 'active'>, file: { readonly hash: string } | null | undefined): ZeroBlock | null {
  const { snapshot, job } = ui;
  return snapshot === null || ui.active || job === null || job.hash !== file?.hash ? null : snapshot.positionCount.start;
}

/** X, Y and Z with an open zero in the systems the file cuts in, or in the board's own without a file. */
export function openAxes(s: JobUi['snapshot'], cuts?: CutSystems): readonly (typeof XYZ)[number][] {
  return XYZ.filter(openIn(s, cuts));
}

function openIn(s: JobUi['snapshot'], cuts?: CutSystems): (axis: MotionAxis) => boolean {
  if (s === null) return () => false;
  const active = activeCode(s);
  const named = cuts === undefined || cuts.systems.length === 0 ? ['board' as const] : cuts.systems;
  // The board's own system, when it was not read, can be any of them.
  const used = named.map((c) => (c === 'board' ? active : c));
  const open = Object.entries(s.positionCount.zeros).filter(([system]) => used.some((c) => c === null || c === `G${53 + Number(system)}`));
  return (axis) => open.some(([, zeros]) => zeros[axis] !== undefined);
}

/** Why Go to zero is off for these axes, or null: it would drive to the old zero. */
export function goWaits(s: JobUi['snapshot'] | undefined, axes: readonly MotionAxis[]): string | null {
  const open = axes.filter(openIn(s ?? null));
  return open.length === 0 ? null : `Set ${axesText(open)} zero again first.`;
}

const byTool = (axis: MotionAxis): boolean => XYZ.some((a) => a === axis);

/** What is to be set now: X, Y and Z by the place of the tool, before an axis that turns. */
export function nextAxes({ axes }: ZeroBlock): readonly MotionAxis[] {
  const placed = axes.filter(byTool);
  return placed.length > 0 ? placed : axes;
}

/** An axis that is set by the place of the tool is still open. */
export const placedByTool = ({ axes }: ZeroBlock): boolean => axes.some(byTool);

/** The turning axes the open file waits for. In the Zero step those asked for before (`kept`) stay, set or not. */
export function askedAxes(kept: readonly MotionAxis[], block: ZeroBlock | null): readonly MotionAxis[] {
  const asked = block?.axes.filter((axis) => !byTool(axis)) ?? [];
  return jobStep.value === 'zero' ? [...new Set([...kept, ...asked])] : asked;
}

/** This zero button is the next press in the Zero step: XYZ while all three are open, else each open axis. */
export function zeroNext(s: JobUi['snapshot'], block: ZeroBlock | null, axes: readonly MotionAxis[]): boolean {
  if (s === null || block === null || jobStep.value !== 'zero') return false;
  if (!block.systems.some((system) => `G${53 + system}` === activeCode(s))) return false;
  const next = nextAxes(block);
  return next.length === XYZ.length ? axes.length === XYZ.length : axes.length === 1 && next.some((axis) => axis === axes[0]);
}

/** Brings the reason on the Zero card into view: on a phone the card is under the picture. */
export function showZeroAgain(doc: Document = document): void {
  requestAnimationFrame(() => doc.querySelector('[data-place="zero-again"]')?.scrollIntoView({ block: 'center' }));
}
