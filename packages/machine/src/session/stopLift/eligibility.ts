/**
 * Which boards may lift Z after Stop job (SAFETY §4.4a Safe Z). None may until its hardware and exact build have passed
 * the bench checks and the owner has approved them: then it gets a line here, with the time measured on the bench.
 * On any other board Run reads nothing, moves nothing and shows nothing for it.
 */
import type { SessionConfig, SessionState } from '../types.ts';
import type { LiftBuild } from './types.ts';

export const LIFT_BUILDS: readonly LiftBuild[] = Object.freeze([]);

/** Up to 450.08 the first move after `!` and `%` starts at the stopped block's speed, without a ramp. In hundredths. */
const FIRST_FB = 45009;
/** The longest wait from the last closing answer to the lift, whatever was measured. */
const MOST_MS = 3000;

/** The entry of this board and build, or null: it may not lift. */
export function liftBuild(config: SessionConfig, { identity, classification }: SessionState): LiftBuild | null {
  if (classification?.mode !== 'full' || classification.dialectId !== 'tinyg-en' || !identity?.id?.trim()) return null;
  const { hv, fb, fbs = null } = identity;
  if (typeof fb !== 'number' || Math.round(fb * 100) < FIRST_FB) return null;
  const build = (config.liftBuilds ?? LIFT_BUILDS).find((b) => b.hv === hv && b.fb === fb && b.fbs === fbs);
  return build !== undefined && build.worstMs > 0 && Number.isFinite(build.worstMs) ? build : null;
}

/** How long after the last closing answer the lift may still be written, ms: twice the worst case measured. */
export function liftWindowMs(build: LiftBuild): number {
  return Math.min(2 * build.worstMs, MOST_MS);
}
