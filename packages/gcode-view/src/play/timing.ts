/**
 * How long each move takes in Play preview (owner, 2026-11-09: "play preview should just play the gcode and the
 * movements"; SAFETY H15 and T-S41 amended): a timing provider gives a duration per segment. Today's provider is
 * the programmed speeds: F for feeds and arcs, a stated rapid rate for rapids. It is not the machine's timing:
 * acceleration, junctions and the planner are not modelled, and the page says so while it plays.
 *
 * The seam: a later provider (Analyze's predicted speeds) only has to return its own durations. Pure.
 */
import type { Timeline } from './timeline.ts';
import { runSliced, type SliceOptions } from '../slicer.ts';
import { SEGMENT, type SegmentList } from '../segments.ts';

/** Rapids when the machine's rapid rate is not known, mm/min. */
export const DEFAULT_RAPID_MM_MIN = 5000;
/** A feed move before any F (the file check flags it), mm/min. */
export const DEFAULT_FEED_MM_MIN = 1000;

export interface TimingProvider {
  /** What the timing is, in plain words, for the page. */
  readonly label: string;
  /** Seconds for the segment ending at each vertex (0 for a break). */
  durations(list: SegmentList): Float32Array;
}

const KIND_MASK = 0x7f;

function rapidRate(value = DEFAULT_RAPID_MM_MIN): number {
  return value > 0 && Number.isFinite(value) ? value : DEFAULT_RAPID_MM_MIN;
}

function feedRate(value: number | undefined): number {
  return value !== undefined && value > 0 && Number.isFinite(value) ? value : DEFAULT_FEED_MM_MIN;
}

function seconds(list: SegmentList, k: number, feed: number, rapid: number): number {
  if (k === 0) return 0;
  const kind = (list.kinds[k] as number) & KIND_MASK;
  if (kind === SEGMENT.BREAK) return 0;
  const v = list.vertices;
  const a = (k - 1) * 3;
  const b = k * 3;
  const len = Math.hypot((v[b] as number) - (v[a] as number), (v[b + 1] as number) - (v[a + 1] as number), (v[b + 2] as number) - (v[a + 2] as number));
  return (len / (kind === SEGMENT.RAPID ? rapid : feed)) * 60;
}

/** Feeds and arcs at the programmed F of their line (mm/min), rapids at the machine rate. */
export function programmedTiming(lineFeeds: Float32Array, rapidMmPerMin?: number): TimingProvider {
  const rapid = rapidRate(rapidMmPerMin);
  return {
    label: 'programmed speeds',
    durations(list) {
      const { kinds, lineToVertex: ltv } = list;
      const out = new Float32Array(kinds.length);
      for (let line = 0; line < ltv.length - 1; line++) {
        const feed = feedRate(lineFeeds[line]);
        for (let k = ltv[line] as number; k < (ltv[line + 1] as number); k++) out[k] = seconds(list, k, feed, rapid);
      }
      return out;
    },
  };
}

/** Sum in the same order as buildTimeline. Round each duration as the Float32Array would.
 * Count empty lines and vertices separately so even a single long arc yields. */
export async function prepareTimeline(list: SegmentList, feeds: Float32Array, rapidMmPerMin?: number, options: SliceOptions = {}): Promise<Timeline> {
  const rapid = rapidRate(rapidMmPerMin);
  const at = new Float64Array(list.kinds.length);
  let total = 0;
  function* steps() {
    const ltv = list.lineToVertex;
    let work = 0;
    for (let line = 0; line < ltv.length - 1; line++) {
      if (++work % 4096 === 0) yield;
      const feed = feedRate(feeds[line]);
      for (let k = ltv[line] as number; k < (ltv[line + 1] as number); k++) {
        if (++work % 4096 === 0) yield;
        total += Math.fround(seconds(list, k, feed, rapid));
        at[k] = total;
      }
    }
  }
  await runSliced(steps(), options);
  return { at, total };
}
