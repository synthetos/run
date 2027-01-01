import type { MotionCtx, TypedMoveCtx } from './types.ts';
import { piecesLeft } from './typedPieces.ts';

export const NOT_VERIFIED = 'Position not verified.';

/** This press has more to send: steps, the rest of a typed move, or the rest of a jog (a held one always has). */
export function hasMore(ctx: MotionCtx): boolean {
  if (ctx.op === 'typed') return ctx.steps.length > 0 || !(ctx.typed as TypedMoveCtx).raised || piecesLeft(ctx);
  return ctx.steps.length > 0 || (ctx.jog !== null && (ctx.jog.remainingMm ?? 1) > 1e-9);
}
