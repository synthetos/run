/**
 * The carve of one file into one stock (docs/design/tool-sim.md, slice 2):
 * walks the segment list line by line, sweeping each move with the tool
 * active on that line, up to a target line, in small steps a worker can
 * interleave with messages. Scrubbing back restores the nearest keyframe at
 * or before the target and carves forward; scrubbing forward carries on.
 * Pure apart from its own state.
 *
 * Tools come per tool-change point (`CarveTools`): a line whose tool is null
 * (not in the tool table, an M6 with no T, before the first M6) carves
 * nothing, never a guessed size. Moves marked uncertain (the position may
 * not be what the program intends) carve nothing either. Rapids carve: a
 * rapid into the stock cuts too.
 *
 * A target may carry a tip (tip.ts): the line being cut is carved part way, up to the tool, so a long line shows
 * as the tool goes instead of only once it ends. A later tip on the same line carries on from where the last
 * one stopped; an earlier one restores, as scrubbing back does.
 *
 * It also notes where the cut goes below the stock's bottom (belowStock.ts),
 * kept with each keyframe so a restore brings back what was found by then.
 *
 * It does not pick tools from the tool table (the page does), talk to a
 * worker (worker.ts) or draw (mesh.ts).
 */
import type { SegmentList } from '../segments.ts';
import { CarveCursor, type CarveTools } from './carveCursor.ts';
import { createHeightmap, fullRect, unionRect, type CellRect, type GridSpec, type Heightmap } from './heightmap.ts';
import { createKeyframes, keyframeInterval, KEYFRAME_CAP_BYTES, type Keyframes } from './keyframes.ts';
import { emptyDirty, isDirty } from './sweep.ts';
import { noteBelow, type BelowStock } from './belowStock.ts';
import { tipInLine, tipProgress, type CarveTip } from './tip.ts';

export type { CarveTools } from './carveCursor.ts';

export interface CarveStep {
  /** The cells changed by this step (or by a restore before it), or null. */
  readonly dirty: CellRect | null;
  /** Lines 0..through-1 are carved. */
  readonly through: number;
  readonly done: boolean;
}

export interface Carver {
  readonly heightmap: Heightmap;
  readonly through: number;
  readonly target: number;
  /** The lowest top Z in the heightmap (the top when nothing is cut). */
  readonly lowest: number;
  /** Where the lines carved so far go below the stock, or null. */
  readonly below: BelowStock | null;
  readonly keyframes: Keyframes<CarverMeta>;
  /**
   * Sets the target (lines 0..target-1 carved, and line `target` up to `tip` when given and on that line). When
   * the carve is already past it, restores a keyframe: the whole grid is dirty.
   */
  seek(target: number, tip?: CarveTip | null): CellRect | null;
  /** Carves at most `budget` moves toward the target. */
  step(budget: number): CarveStep;
}

export interface CarverOptions {
  readonly keyframeCapBytes?: number;
}

/** What the carver keeps with each keyframe. */
interface CarverMeta {
  readonly below: BelowStock | null;
}

function lowestOf(data: Float32Array, top: number): number {
  let m = top;
  for (let k = 0; k < data.length; k++) {
    const h = data[k] as number;
    if (h < m && h > -1e29) m = h;
  }
  return m;
}

export function createCarver(list: SegmentList, spec: GridSpec, tools: CarveTools, options: CarverOptions = {}): Carver {
  const heightmap = createHeightmap(spec);
  const z = heightmap.z;
  const initial = z.slice();
  const ltv = list.lineToVertex;
  const cursor = new CarveCursor(list, heightmap, tools);
  const { line, dirty } = cursor;
  const lines = ltv.length - 1;
  const cap = options.keyframeCapBytes ?? KEYFRAME_CAP_BYTES;
  const keyframes = createKeyframes<CarverMeta>(keyframeInterval(lines, z.length, cap), cap);
  const bottom = Math.fround(spec.bottom);
  let through = 0;
  let target = 0;
  let lowest = spec.top;
  let below: BelowStock | null = null;
  let pending: CellRect | null = null;
  /** The tip on the target line, or null. */
  let tip: CarveTip | null = null;

  function restore(to: number): void {
    const kf = keyframes.atOrBefore(to);
    z.set(kf === null ? initial : kf.z);
    through = kf === null ? 0 : kf.line;
    cursor.restore(through, ltv[through] as number);
    lowest = lowestOf(z, spec.top);
    below = kf === null ? null : kf.meta.below;
    pending = fullRect(spec);
  }

  return {
    heightmap,
    keyframes,
    get through() {
      return through;
    },
    get target() {
      return target;
    },
    get lowest() {
      return lowest;
    },
    get below() {
      return below;
    },
    seek(next, nextTip = null) {
      target = Math.max(0, Math.min(lines, Math.floor(next)));
      tip = nextTip !== null && tipInLine(list, target, nextTip) ? nextTip : null;
      // Past the target: whole lines beyond it, or further along the target line than the tip (or any of it, without one).
      const want = tip === null ? (ltv[target] as number) : tipProgress(tip);
      if (through > target || (through === target && cursor.progress > want + 1e-9)) restore(target);
      return pending;
    },
    step(budget) {
      cursor.beginStep();
      while (through < target && cursor.moves < budget) {
        const end = ltv[through + 1] as number;
        if (cursor.carveLine(through, end, budget)) {
          below = noteBelow(below, through, line.lowest, bottom);
          cursor.mergeLine();
          Object.assign(line, emptyDirty());
          through++;
          if (through % keyframes.interval === 0) keyframes.put(through, z, { below });
        }
      }
      // Then the target line up to the tip: the segments before it whole, the tip's segment part way.
      if (through === target && tip !== null) cursor.carveToTip(through, tip, budget);
      // A line part way through: its cells so far go out with this step; its depth is noted when it finishes.
      cursor.mergeLine();
      line.x0 = line.y0 = Infinity;
      line.x1 = line.y1 = -Infinity;
      if (dirty.lowest < lowest) lowest = dirty.lowest;
      const swept = isDirty(dirty) ? { x: dirty.x0, y: dirty.y0, w: dirty.x1 - dirty.x0 + 1, h: dirty.y1 - dirty.y0 + 1 } : null;
      const out = unionRect(pending, swept);
      pending = null;
      const reached = tip === null || cursor.shapeAt(through) === null || cursor.progress >= tipProgress(tip) - 1e-9;
      return { dirty: out, through, done: through >= target && reached };
    },
  };
}
