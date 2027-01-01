/**
 * The work zeros a file takes its places from, by coordinate system and axis: those that must be right before Start.
 * A relative move, a move in machine coordinates and a line that moves nothing take none. B and C are not followed: Run
 * has no zero button for them.
 */
import type { Word } from './lex.ts';
import type { Plane } from './geometry.ts';
import type { UsedZeros, Wcs } from './types.ts';

type ZeroAxis = UsedZeros['axes'][number];

const LINEAR: readonly ZeroAxis[] = ['X', 'Y', 'Z'];
const AXES: readonly ZeroAxis[] = [...LINEAR, 'A'];
const PLANE_AXES: Readonly<Record<Plane, readonly ZeroAxis[]>> = { G17: ['X', 'Y'], G18: ['X', 'Z'], G19: ['Y', 'Z'] };

export interface ZeroUse {
  readonly plane: Plane | null;
  readonly arcDistance: 'G90.1' | 'G91.1' | null;
  readonly axisWords: readonly Word[];
  readonly isLinearMove: boolean;
  readonly isArcMove: boolean;
  readonly action: string | undefined;
  readonly g53: boolean;
  readonly distance: 'G90' | 'G91' | null;
}

/** The axes this line takes to a place counted from their work zero (a G28 or G30 goes by way of a work place). */
export function zeroAxes({ plane, arcDistance, axisWords, isLinearMove, isArcMove, action, g53, distance }: ZeroUse): readonly ZeroAxis[] {
  const relative = distance === 'G91';
  // An arc moves both axes of its plane also without their words: its parts, when it is split, are written with them,
  // and under G90.1 its centre is a work place even in G91.
  const arc = isArcMove && (!relative || arcDistance === 'G90.1') ? (plane === null ? LINEAR : PLANE_AXES[plane]) : [];
  const moves = isLinearMove || isArcMove || action === 'G28' || action === 'G30';
  const named = moves && !g53 && !relative ? axisWords.map((w) => w.letter) : [];
  return AXES.filter((axis) => arc.includes(axis) || named.includes(axis));
}

/** Collects them over the file, in its order. */
export class ZeroUses {
  readonly #axes = new Map<Wcs | null, Set<ZeroAxis>>();

  add(system: Wcs | null, axes: readonly ZeroAxis[]): void {
    if (axes.length === 0) return;
    const known = this.#axes.get(system) ?? new Set();
    for (const axis of axes) known.add(axis);
    this.#axes.set(system, known);
  }

  get all(): readonly UsedZeros[] {
    return [...this.#axes].map(([system, axes]) => ({ system, axes: AXES.filter((axis) => axes.has(axis)) }));
  }
}
