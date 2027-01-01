/** Planner capacity, executing block and current readouts of the simulated motion queue. */
import '../marker.ts';
import { pointAt, travelDistance, zeroVec, type Block, type Running, type Vec } from './motionPath.ts';

export abstract class MotionPlanner {
  readonly pool: number;
  readonly queue: Block[] = [];
  readonly #runtime: { current: Running | null; lastLine: number; position: Vec } = {
    current: null, lastLine: 0, position: zeroVec(),
  };

  constructor(pool: number) {
    this.pool = pool;
  }

  protected get runtime() { return this.#runtime; }

  /** Free planner buffers; EN dwell timers may outlive their freed planner slot. */
  available(): number {
    return this.pool - this.queue.length;
  }

  push(block: Block): void {
    if (this.queue.length >= this.pool) throw new Error('planner pool exhausted (the firmware would have panicked; the model never queues past its headroom)');
    this.queue.push(block);
  }

  /** The block being executed, if any. */
  current(): Block | null {
    return this.#runtime.current?.block ?? null;
  }

  /** True when nothing is executing: idle, or held at zero velocity. */
  runtimeIdle(): boolean {
    return this.#runtime.current === null || this.#runtime.current.phase.kind === 'held';
  }

  isHeld(): boolean {
    return this.#runtime.current?.phase.kind === 'held';
  }

  /** The current block is a move (an ALINE). */
  executingMove(): boolean {
    return this.#runtime.current?.block.kind === 'move';
  }

  executingDwell(): boolean {
    return this.#runtime.current?.block.kind === 'dwell';
  }

  /** Line number of the executing block, or of the last one executed. */
  line(): number {
    return this.#runtime.current?.block.line ?? this.#runtime.lastLine;
  }

  /** Machine position now. */
  position(now: number): Vec {
    const r = this.#runtime.current;
    if (r === null || r.block.kind !== 'move') return [...this.#runtime.position];
    return pointAt(r.block.path, travelDistance(r, now));
  }

  decelerationRemaining(now: number): number | null {
    const phase = this.runtime.current?.phase;
    return phase?.kind === 'decel' ? phase.t0 + phase.duration - now : null;
  }

  /** Velocity now, mm/min. */
  velocity(now: number): number {
    const r = this.#runtime.current;
    if (r === null || r.block.kind !== 'move') return 0;
    const v = r.block.feed;
    if (r.phase.kind === 'cruise') {
      const { rampMs, t0 } = r.phase;
      return rampMs ? v * Math.max(0, Math.min(1, (now - t0) / rampMs)) : v;
    }
    if (r.phase.kind === 'held') return 0;
    const tau = Math.min(Math.max(now - r.phase.t0, 0), r.phase.duration);
    return r.phase.duration ? r.phase.entry * (1 - tau / r.phase.duration) : 0;
  }

  /** The speed a board with acceleration would report: lower within `rampMs` of either end of a move, never 0. */
  reportedVelocity(now: number, rampMs = 0): number {
    const r = this.#runtime.current;
    const v = this.velocity(now);
    if (rampMs <= 0 || r?.block.kind !== 'move' || r.phase.kind !== 'cruise') return v;
    const done = travelDistance(r, now);
    const toEnd = (Math.min(done, r.block.path.length - done) * 60_000) / v;
    return v * Math.min(1, Math.max(0.05, toEnd / rampMs));
  }
}
