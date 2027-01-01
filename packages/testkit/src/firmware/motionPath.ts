/** Paths and block interpolation shared by the planner and runtime. */
import '../marker.ts';
export const AXES = ['x', 'y', 'z', 'a', 'b', 'c'] as const;
export type Axis = (typeof AXES)[number];
export type Vec = [number, number, number, number, number, number];

export const zeroVec = (): Vec => [0, 0, 0, 0, 0, 0];

export interface LinePath {
  readonly kind: 'line';
  readonly from: Vec;
  readonly to: Vec;
  readonly length: number;
}

export interface ArcPath {
  readonly kind: 'arc';
  readonly from: Vec;
  readonly to: Vec;
  /** Plane axes (indices into Vec) and the linear (helix) axis. */
  readonly axis0: number;
  readonly axis1: number;
  readonly linearAxis: number;
  readonly center0: number;
  readonly center1: number;
  readonly radius: number;
  /** Start angle: axis0 = c0 + r·sin θ, axis1 = c1 + r·cos θ (@cite EN plan_arc.c:634-636). */
  readonly theta: number;
  /** Signed angular travel in radians. */
  readonly sweep: number;
  readonly length: number;
}

export type Path = LinePath | ArcPath;

export type Block =
  | { readonly kind: 'move'; readonly path: Path; readonly feed: number; readonly line: number }
  | { readonly kind: 'dwell'; readonly ms: number; readonly line: number }
  | { readonly kind: 'command'; readonly label: string; readonly line: number | null; readonly run: () => void };

export interface MotionHooks {
  /**
   * Earliest time >= t at which `block` may start, or null while the
   * firmware blocks execution (program pause, hold, startup delay unknown).
   */
  earliestStart(block: Block, t: number): number | null;
  /** The runtime started executing `block` at time t. */
  onStart(block: Block, t: number): void;
  /** The runtime freed `block`; `empty` tells whether the queue is now empty. */
  onFree(block: Block, empty: boolean, t: number): void;
  /** A feedhold reached zero velocity at time t. */
  onHoldReached(t: number): void;
  /**
   * The axis is INHIBITED (am=2) now. The kinematics read the live axis mode
   * on every segment and force an inhibited axis's joint to 0 (@cite EN
   * kinematics.c:59; TG kinematics.c:63).
   */
  inhibited(axis: number): boolean;
}

type Phase =
  | { readonly kind: 'cruise'; readonly rampMs?: number; readonly t0: number; readonly d0: number }
  | { readonly kind: 'decel'; readonly entry: number; readonly t0: number; readonly d0: number; readonly duration: number }
  | { readonly kind: 'held'; readonly d: number };

export interface Running {
  readonly block: Block;
  readonly start: number;
  phase: Phase;
}

/** Position at distance `d` along a path. */
export function pointAt(path: Path, d: number): Vec {
  const s = path.length > 0 ? Math.min(Math.max(d / path.length, 0), 1) : 1;
  if (path.kind === 'line') return path.from.map((f, i) => f + ((path.to[i] as number) - f) * s) as Vec;
  const out = path.from.map((f, i) => f + ((path.to[i] as number) - f) * s) as Vec;
  const theta = path.theta + path.sweep * s;
  out[path.axis0] = path.center0 + path.radius * Math.sin(theta);
  out[path.axis1] = path.center1 + path.radius * Math.cos(theta);
  if (s === 1) {
    out[path.axis0] = path.to[path.axis0] as number;
    out[path.axis1] = path.to[path.axis1] as number;
  }
  return out;
}

export function distance(a: Vec, b: Vec): number {
  return Math.hypot(...a.map((v, i) => v - (b[i] as number)));
}

export function travelDistance(r: Running, now: number): number {
  const b = r.block;
  if (b.kind !== 'move') return 0;
  const v = b.feed / 60_000;
  const p = r.phase;
  if (p.kind === 'held') return p.d;
  if (p.kind === 'cruise') {
    const elapsed = Math.max(0, now - p.t0);
    const ramp = p.rampMs ?? 0;
    const effective = elapsed < ramp ? elapsed * elapsed / (2 * ramp) : elapsed - ramp / 2;
    return Math.min(p.d0 + v * effective, b.path.length);
  }
  const tau = Math.min(Math.max(now - p.t0, 0), p.duration);
  const d = p.duration > 0 ? p.d0 + (p.entry / 60_000) * (tau - (tau * tau) / (2 * p.duration)) : p.d0;
  return Math.min(d, b.path.length);
}
