/**
 * Planner queue and runtime: coarse kinematics on the virtual clock.
 *
 * RUN_PLAN §8.1 asks for "coarse trapezoid moves, good enough for timing,
 * position reports and overrun measurement" (OLD-TP §7). This module is that
 * coarse layer, shared by both firmware models:
 * - a fixed pool of planner buffers; a block holds its buffer until the
 *   runtime frees it, as in `mpBufferPool_t` (@cite EN planner.h:83);
 * - moves cruise except for a restart ramp on EN 450.09 and later; a feedhold
 *   decelerates linearly to zero over a fixed time, or sooner if the block
 *   ends first;
 * - dwells take their time; queued commands (spindle, coolant, program
 *   stop/end) run the moment the runtime reaches them, in queue order.
 *
 * Which block may start, what a hold means and what happens at cycle end are
 * firmware behaviour and live in the models, which drive this through
 * `MotionHooks`. The kinematic simplifications are listed in STATUS.md as
 * model limits; no safety claim may rest on them.
 */

import '../marker.ts';
import { MotionPlanner } from './motionPlanner.ts';
import { AXES, zeroVec, pointAt, travelDistance, type Block, type MotionHooks, type Running, type Vec } from './motionPath.ts';

export { AXES, zeroVec, pointAt, distance, type Axis, type Vec, type LinePath, type ArcPath, type Path, type Block, type MotionHooks } from './motionPath.ts';

export class Motion extends MotionPlanner {
  readonly #hooks: MotionHooks;
  readonly #releaseDwellSlot: boolean;
  readonly #restartMs: number;
  #restart = false;
  #t = 0;
  /**
   * Motor space (finding: inhibited axis). `#steps` is the runtime's step
   * target per axis in axis units (`mr.target_steps / steps_per_unit`, one
   * motor per axis); `#motor` is where each motor physically is, in the same
   * units, relative to power-up. Each executed segment sets the step target
   * to the joint of the segment's ABSOLUTE target, the joint being 0 on an
   * inhibited axis, and moves the motor by the difference from the previous
   * step target (@cite EN plan_exec.c:742-751; TG plan_exec.c:718-727). So an
   * axis inhibited while its step target is away from 0 is driven back to
   * step 0 by the next move of any axis, and an axis un-inhibited while its
   * position is away from 0 is driven out to it, while the reported position
   * (`mpo`) shows neither. A step resync (`mp_set_steps_to_runtime_position`,
   * from `cm_set_position` and G28.3) rewrites the step target from the
   * position without moving any motor (@cite EN planner.c:188-202; TG
   * planner.c:160-170).
   */
  #steps: Vec = zeroVec();
  #motor: Vec = zeroVec();

  constructor(pool: number, hooks: MotionHooks, releaseDwellSlot = false, restartMs = 0) {
    super(pool);
    this.#restartMs = restartMs;
    this.#hooks = hooks;
    this.#releaseDwellSlot = releaseDwellSlot;
  }

  /** Set the idle machine position (G92-free set-position, homing stand-ins, flush resync); the step target follows (`cm_set_position`). */
  setPosition(p: Vec): void {
    if (this.runtime.current?.block.kind === 'move') throw new Error('cannot set position while a move runs');
    this.runtime.position = [...p];
    this.#resyncSteps();
  }

  /**
   * Physical motor positions now, axis units (mm on X/Y/Z, degrees on A/B/C),
   * relative to power-up. Unlike `position()`, this is where the motors are:
   * an inhibited axis's motor stays at step 0 while its position moves.
   */
  motorPosition(now: number): Vec {
    const r = this.runtime.current;
    if (r === null || r.block.kind !== 'move' || r.phase.kind === 'held') return [...this.#motor];
    const pos = pointAt(r.block.path, travelDistance(r, now));
    return this.#motor.map((m, i) => m + this.#joint(pos, i) - (this.#steps[i] as number)) as Vec;
  }

  /** The joint of axis i at position `pos`: 0 on an inhibited axis (@cite EN kinematics.c:59; TG kinematics.c:63). */
  #joint(pos: Vec, i: number): number {
    return this.#hooks.inhibited(i) ? 0 : (pos[i] as number);
  }

  /** One executed segment ending at `pos`: every motor moves to its new step target. */
  #segment(pos: Vec): void {
    for (let i = 0; i < AXES.length; i++) {
      const j = this.#joint(pos, i);
      this.#motor[i] = (this.#motor[i] as number) + j - (this.#steps[i] as number);
      this.#steps[i] = j;
    }
  }

  /** `mp_set_steps_to_runtime_position()`: step targets from the position, no motor moves. */
  #resyncSteps(): void {
    for (let i = 0; i < AXES.length; i++) this.#steps[i] = this.#joint(this.runtime.position, i);
  }

  /** Run the queue up to `now`, firing hooks at the virtual times things happen. */
  advance(now: number): void {
    for (let guard = 0; guard < 100_000; guard++) {
      if (this.#t > now) return;
      const r = this.runtime.current;
      if (r !== null) {
        const end = this.#endOf(r);
        if (end === null || end > now) {
          this.#t = now;
          return;
        }
        this.#t = Math.max(this.#t, end);
        this.#finishPhase(r, end);
        continue;
      }
      const next = this.queue[0];
      if (next === undefined) {
        this.#t = now;
        return;
      }
      const at = this.#hooks.earliestStart(next, this.#t);
      if (at === null || at > now) {
        this.#t = now;
        return;
      }
      this.#t = Math.max(this.#t, at);
      this.#start(next, this.#t);
    }
    throw new Error('motion runtime: too many block transitions in one advance');
  }

  /**
   * Begin a feedhold at time t. A running move decelerates. A dwell is not
   * a move: the hold stays pending and the firmware applies it when the next
   * move would start (both builds plan the hold inside the line executor).
   * Returns what happened so the firmware can set its hold state.
   */
  startHold(t: number, decelMs: number): 'decel' | 'pending' | 'idle' {
    const r = this.runtime.current;
    if (r === null) return 'idle';
    if (r.block.kind === 'dwell') return 'pending';
    if (r.block.kind !== 'move' || r.phase.kind !== 'cruise') return r.phase.kind === 'held' ? 'idle' : 'decel';
    const d = travelDistance(r, t);
    const remaining = r.block.path.length - d;
    const entry = this.velocity(t);
    const vPerMs = entry / 60_000;
    const full = (vPerMs * decelMs) / 2;
    const duration = vPerMs > 0 ? (remaining >= full ? decelMs : (2 * remaining) / vPerMs) : 0;
    r.phase = { kind: 'decel', entry, t0: t, d0: d, duration };
    return 'decel';
  }

  // Model the 450.07 interrupted search: one block remains occupied.
  // Only the reported coordinate jumps. The motor stopped partway along it.
  strandSearch(): void {
    const r = this.runtime.current;
    if (r?.block.kind !== 'move' || r.phase.kind !== 'held') throw new Error('expected a stopped homing move');
    this.queue.splice(1);
    r.phase = { kind: 'held', d: r.block.path.length };
  }

  /** Leave a hold: a held move continues from where it stopped at cruise speed. */
  resume(t: number): void {
    const r = this.runtime.current;
    if (r === null) return;
    if (r.phase.kind === 'held') r.phase = { kind: 'cruise', t0: t, d0: r.phase.d };
    this.#t = Math.max(this.#t, t);
  }

  /**
   * Drop every queued block. The runtime must be idle (stopped); the held
   * block goes too. `cm_queue_flush()` then sets every axis's position from
   * the runtime, which resyncs the step targets (@cite EN
   * canonical_machine.c:2144-2147; TG canonical_machine.c:1307-1309).
   */
  flush(t: number): void {
    if (!this.runtimeIdle()) throw new Error('flush while the runtime moves');
    if (this.runtime.current !== null) this.runtime.position = this.position(t);
    if (this.runtime.current?.block.kind === 'move') this.#restart = true;
    this.runtime.current = null;
    this.queue.length = 0;
    this.#resyncSteps();
  }

  /** Stop at once, wherever the runtime is (a stepper reset): no deceleration, the block is abandoned. */
  halt(t: number): void {
    if (this.runtime.current !== null) {
      this.runtime.position = this.position(t);
      if (this.runtime.current.block.kind === 'move' && this.runtime.current.phase.kind !== 'held') this.#segment(this.runtime.position);
      const block = this.runtime.current.block;
      this.runtime.current = null;
      const i = this.queue.indexOf(block);
      if (i >= 0) this.queue.splice(i, 1);
    }
    this.#t = Math.max(this.#t, t);
  }

  #start(block: Block, t: number): void {
    if (block.kind === 'command') {
      this.queue.shift();
      this.runtime.lastLine = block.line ?? this.runtime.lastLine;
      this.#hooks.onStart(block, t);
      block.run();
      this.#hooks.onFree(block, this.queue.length === 0, t);
      return;
    }
    if (block.kind === 'move') {
      this.runtime.position = [...block.path.from];
      // The first segment's kinematics run at once: an inhibited axis's step target goes to 0.
      this.#segment(this.runtime.position);
    }
    // N119: a flushed hold or dwell leaves no entry velocity. Cap the
    // linear ramp at one cruise transit so short pieces still finish exactly.
    const rampMs = this.#restart && block.kind === 'move'
      ? Math.min(this.#restartMs, block.path.length * 60_000 / block.feed) : 0;
    this.#restart = block.kind === 'dwell';
    this.runtime.current = { block, start: t, phase: { kind: 'cruise', t0: t, d0: 0, rampMs } };
    this.runtime.lastLine = block.line;
    this.#hooks.onStart(block, t);
    if (block.kind === 'dwell' && this.#releaseDwellSlot) {
      this.queue.shift();
      this.#hooks.onFree(block, this.queue.length === 0, t);
    }
  }

  /** When the current phase ends, or null if it never ends on its own (held). */
  #endOf(r: Running): number | null {
    const b = r.block;
    if (b.kind === 'dwell') return r.start + b.ms;
    if (b.kind !== 'move') return r.start;
    const p = r.phase;
    if (p.kind === 'held') return null;
    if (p.kind === 'decel') return p.t0 + p.duration;
    const vPerMs = b.feed / 60_000;
    if (vPerMs <= 0) return null;
    return p.t0 + (b.path.length - p.d0) / vPerMs + (p.rampMs ?? 0) / 2;
  }

  #finishPhase(r: Running, t: number): void {
    const b = r.block;
    if (b.kind === 'move' && r.phase.kind === 'decel') {
      const d = Math.min(r.phase.d0 + (r.phase.entry / 60_000) * (r.phase.duration / 2), b.path.length);
      if (d >= b.path.length - 1e-9) {
        this.#free(r, t, b.path.to);
      } else {
        this.#segment(pointAt(b.path, d));
        r.phase = { kind: 'held', d };
      }
      this.#hooks.onHoldReached(t);
      return;
    }
    this.#free(r, t, b.kind === 'move' ? b.path.to : this.runtime.position);
  }

  #free(r: Running, t: number, end: Vec): void {
    if (r.block.kind === 'move') this.#segment(end);
    this.runtime.position = [...end];
    this.runtime.current = null;
    const i = this.queue.indexOf(r.block);
    if (i >= 0) {
      this.queue.splice(i, 1);
      this.#hooks.onFree(r.block, this.queue.length === 0, t);
    }
  }
}
