import type { GcodeRule } from '@synthetos/protocol';
import {
  PLANES,
  modelArc,
  wordEnd,
  type Axis,
  type WordEnd,
  type WordPlaces
} from '@synthetos/safety';
import { KIND, LINE_FLAG } from '../types.ts';
import { PLANE_INDEX } from './constants.ts';
import { type Pos } from './contract.ts';
import { offset, unitScale, work } from './coordinates.ts';
import { addFinding } from './findings.ts';
import { jump, kindBits } from './linear.ts';
import { type InterpreterContext } from './state.ts';
import { estimateTime } from './timing.ts';

/** The dialect's rule against this arc: its plane, or P beside an end point. */
function arcRule(ctx: InterpreterContext, axisWords: ReadonlyMap<Axis, number>, params: ReadonlyMap<string, number>): GcodeRule | undefined {
  const { a0, a1 } = PLANES[ctx.plane];
  const turnsWithEnd = (params.get('P') ?? 0) >= 1 && (axisWords.has(a0) || axisWords.has(a1));
  return ctx.dialect.gcode.blocked.find((r) => (r.kind === 'arcInPlane' && r.plane === ctx.plane) || (r.kind === 'arcTurnsWithEnd' && turnsWithEnd));
}

interface ArcTarget {
  readonly to: Pos;
  /** The words the axes stood at before this line. */
  readonly before: WordPlaces;
}

/** The end by the words alone, where they decide it: as in the check (safety analyze/arcWords.ts). */
function arcWordEnd(ctx: InterpreterContext, { before }: ArcTarget, params: ReadonlyMap<string, number>, reachMm: number): WordEnd | undefined {
  if (ctx.job.arcCoincidence !== 'position' || ctx.distance !== 'G90' || params.has('R')) return undefined;
  const { a0, a1 } = PLANES[ctx.plane];
  const { words } = ctx.written;
  if (!words.has(a0) && !words.has(a1)) return undefined;
  const tool = Math.max(Math.abs(ctx.tool[a0]), Math.abs(ctx.tool[a1]));
  const end = wordEnd(before, { plane: [a0, a1], words, units: ctx.units, reachMm: reachMm + tool, toolOffset: tool !== 0 });
  const left = end?.same ? params.has('P') : ctx.arcDistance === 'G90.1';
  return left ? undefined : end ?? undefined;
}

/** I, J and K in mm, relative to the start. */
function centreOf(ctx: InterpreterContext, params: ReadonlyMap<string, number>): { c0: number; c1: number } {
  const { a0, a1, o0, o1 } = PLANES[ctx.plane];
  const on = (axis: Axis, letter: string): number => {
    const word = params.get(letter);
    if (ctx.arcDistance !== 'G90.1') return (word ?? 0) * unitScale(ctx);
    return (word === undefined ? work(ctx, axis) : word * unitScale(ctx)) + offset(ctx, axis) - ctx.machine[axis];
  };
  return { c0: on(a0, o0), c1: on(a1, o1) };
}

export function interpretArc(ctx: InterpreterContext, ...[target, axisWords, params, src, n, i]: [target: ArcTarget, axisWords: ReadonlyMap<Axis, number>, params: ReadonlyMap<string, number>, src: number, n: number, i: number]): void {
  const { to } = target;
  const plane = ctx.plane;
  const ax = PLANES[plane];
  const blocked = arcRule(ctx, axisWords, params);
  if (blocked !== undefined) {
    // Never drawn with another firmware's direction or turns: the jump is shown, the arc is not.
    addFinding(ctx, src, n, 'block', blocked.id, blocked.reason);
    ctx.flags[i] = (ctx.flags[i] as number) | LINE_FLAG.NOT_DRAWN;
    jump(ctx, to, i);
    return;
  }
  const a0 = ax.a0 as Axis;
  const a1 = ax.a1 as Axis;
  const lin = ax.lin as Axis;
  const r = params.get('R');
  const p = params.get('P');
  const magnitudeMm = Math.max(...[a0, a1].flatMap((a) => [ctx.machine[a], work(ctx, a), offset(ctx, a)]).map(Math.abs));
  const [d0, d1] = [to[a0] - ctx.machine[a0], to[a1] - ctx.machine[a1]];
  const byWords = arcWordEnd(ctx, target, params, magnitudeMm + Math.abs(d0) + Math.abs(d1));
  const result = modelArc({
    clockwise: ctx.motion === 'G2',
    d0: byWords?.same ? 0 : d0,
    d1: byWords?.same ? 0 : d1,
    wordEnd: byWords,
    dLin: to[lin] - ctx.machine[lin],
    centre: r === undefined ? centreOf(ctx, params) : null,
    radius: r === undefined ? null : r * unitScale(ctx),
    noPlaneEndpoint: !axisWords.has(a0) && !axisWords.has(a1),
    rotations: p ?? null,
    coincidence: ctx.job.arcCoincidence,
    magnitudeMm,
    startUncertaintyMm: 0,
  });
  if (result.kind === 'invalid') {
    addFinding(ctx, src, n, 'block', 'arc-rejected', `the firmware will reject this arc: ${result.detail} (plan_arc.h tolerances)`);
    ctx.flags[i] = (ctx.flags[i] as number) | LINE_FLAG.NOT_DRAWN;
    return;
  }
  if (result.kind === 'ambiguous') {
    addFinding(ctx, src, n, 'block', 'arc-ambiguous', `the firmware's decision for this arc cannot be predicted: ${result.detail}`);
    ctx.flags[i] = (ctx.flags[i] as number) | LINE_FLAG.NOT_DRAWN;
    jump(ctx, to, i);
    return;
  }
  ctx.flags[i] = (ctx.flags[i] as number) | LINE_FLAG.ARC;
  ctx.events.arc(ctx.machine, to, result.arc.lengthMm, ctx.uncertain, ctx.feed, [PLANE_INDEX[plane], result.arc.radius, result.arc.theta, result.arc.travel, to[lin] - ctx.machine[lin]]);
  ctx.arcs++;
  ctx.feedMm += result.arc.lengthMm;
  estimateTime(ctx, result.arc.lengthMm, to, false);
  ctx.pieces.push({ kind: 'arc', line: i, from: { ...ctx.machine }, to, arc: result.arc, plane, k: kindBits(ctx, KIND.ARC) });
  ctx.machine = to;
  ctx.movedYet = true;
}
