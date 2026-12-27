import { SEGMENT, type SegmentList } from '../segments.ts';
import type { ToolShape } from '../toolProfile.ts';
import type { Heightmap } from './heightmap.ts';
import { emptyDirty, isDirty, sweepSegment } from './sweep.ts';
import type { CarveTip } from './tip.ts';

/** The tool at each change point, by list line: lines from `starts[k]` on use `shapes[k]`; before `starts[0]`, none. */
export interface CarveTools {
  /** First list line (0-based) of each tool, ascending. */
  readonly starts: Uint32Array;
  readonly shapes: readonly (ToolShape | null)[];
}

const KIND_MASK = 0x7f;

/** Carries segment and tool position across steps. Line depth survives a partial step. */
export class CarveCursor {
  readonly dirty = emptyDirty();
  readonly line = emptyDirty();
  readonly #tools: CarveTools;
  readonly #heightmap: Heightmap;
  readonly #kinds: Uint8Array;
  readonly #vertices: Float32Array;
  #span = -1;
  #vertex: number;
  #partial = 0;
  moves = 0;

  constructor(list: SegmentList, heightmap: Heightmap, tools: CarveTools) {
    this.#tools = tools;
    this.#heightmap = heightmap;
    this.#kinds = list.kinds;
    this.#vertices = list.vertices;
    this.#vertex = list.lineToVertex[0] ?? 0;
  }

  get progress(): number {
    return this.#vertex + this.#partial;
  }

  restore(through: number, vertex: number): void {
    this.#vertex = vertex;
    this.#span = this.#spanAt(through);
    Object.assign(this.line, emptyDirty());
    this.#partial = 0;
  }

  beginStep(): void {
    Object.assign(this.dirty, emptyDirty());
    this.moves = 0;
  }

  /** Folds the current line's changes into the step's. */
  mergeLine(): void {
    const { line, dirty } = this;
    if (!isDirty(line)) return;
    dirty.x0 = Math.min(dirty.x0, line.x0);
    dirty.y0 = Math.min(dirty.y0, line.y0);
    dirty.x1 = Math.max(dirty.x1, line.x1);
    dirty.y1 = Math.max(dirty.y1, line.y1);
    dirty.lowest = Math.min(dirty.lowest, line.lowest);
  }

  /** The tool index in force at a line: the last start at or before it, or -1. */
  #spanAt(line: number): number {
    let lo = 0;
    let hi = this.#tools.starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((this.#tools.starts[mid] as number) <= line) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }

  shapeAt(line: number): ToolShape | null {
    while (this.#span + 1 < this.#tools.starts.length && (this.#tools.starts[this.#span + 1] as number) <= line) this.#span++;
    return this.#span < 0 ? null : (this.#tools.shapes[this.#span] ?? null);
  }

  /** Sweeps segment `s` (from vertex s - 1 to s) between fractions t0 and t1 with `shape`. */
  #sweepPart(t1: number, shape: ToolShape): void {
    const s = this.#vertex, t0 = this.#partial;
    const vx = this.#vertices;
    const k = this.#kinds[s] as number;
    if ((k & KIND_MASK) === SEGMENT.BREAK || (k & SEGMENT.UNCERTAIN) !== 0 || t1 <= t0) return;
    const a = (s - 1) * 3;
    const b = s * 3;
    const ax = vx[a] as number, ay = vx[a + 1] as number, az = vx[a + 2] as number;
    const dx = (vx[b] as number) - ax, dy = (vx[b + 1] as number) - ay, dz = (vx[b + 2] as number) - az;
    sweepSegment(this.#heightmap, ax + t0 * dx, ay + t0 * dy, az + t0 * dz, ax + t1 * dx, ay + t1 * dy, az + t1 * dz, shape, this.line);
  }

  #advance(end: number, budget: number, shape: ToolShape): void {
    for (; this.#vertex < end && this.moves < budget; this.#vertex++, this.moves++) {
      if (this.#vertex === 0) continue;
      this.#sweepPart(1, shape);
      this.#partial = 0;
    }
  }

  /** True once the last segment has been consumed, including a skipped line. */
  carveLine(through: number, end: number, budget: number): boolean {
    const shape = this.shapeAt(through);
    if (shape === null) {
      this.#vertex = end;
      this.moves++;
    } else {
      this.#advance(end, budget, shape);
    }
    return this.#vertex >= end;
  }

  carveToTip(through: number, tip: CarveTip, budget: number): void {
    const shape = this.shapeAt(through);
    if (shape === null) return;
    this.#advance(tip.vertex, budget, shape);
    if (this.#vertex === tip.vertex && tip.t > this.#partial && this.moves < budget) {
      this.#sweepPart(tip.t, shape);
      this.#partial = tip.t;
      this.moves++;
    }
  }
}
