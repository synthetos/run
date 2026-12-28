import type { Axis, MotionModel } from './types.ts';

export type DurationResult =
  | { readonly kind: 'ok'; readonly seconds: number }
  /** No usable limit for `axis`: `vm` for a rapid, `fr` for a feed move. */
  | { readonly kind: 'noVelocity'; readonly axis: Axis; readonly limit: 'vm' | 'fr' };

/** The report text for a missing limit. */
export function noVelocityMessage(d: Extract<DurationResult, { kind: 'noVelocity' }>): string {
  return d.limit === 'vm'
    ? `no maximum velocity (vm) is known for axis ${d.axis}`
    : `no feed rate maximum (fr) is known for axis ${d.axis}`;
}

/**
 * Modelled duration of a move of `plannerLength` along `moving` axes: a feed move
 * at `min(feedMmPerMin, fr)`, or a rapid at `vm` when `feedMmPerMin` is null.
 */
export function moveSeconds(
  moving: readonly Axis[],
  plannerLength: number,
  feedMmPerMin: number | null,
  motion: MotionModel,
): DurationResult {
  if (plannerLength === 0) return { kind: 'ok', seconds: 0 };
  const rapid = feedMmPerMin === null;
  const table = rapid ? motion.maxVelocity : motion.feedrateMax;
  let limit = Infinity;
  for (const axis of moving) {
    const v = table[axis];
    if (v === undefined || !(v > 0) || !Number.isFinite(v)) return { kind: 'noVelocity', axis, limit: rapid ? 'vm' : 'fr' };
    limit = Math.min(limit, v);
  }
  const v = rapid ? limit : Math.min(feedMmPerMin, limit);
  return { kind: 'ok', seconds: (plannerLength / (v * motion.k)) * 60 };
}

/** Formats a number with at most `decimals` places, no trailing zeros, no exponent and no `-0`. */
export function formatNumber(value: number, decimals: number): string {
  let s = value.toFixed(decimals);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

/** Rounds to `decimals` places, the way `formatNumber` prints. */
export function roundTo(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}


export function decimalsIn(text: string): number {
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}
