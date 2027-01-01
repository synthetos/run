import { onJobMotionTimeout } from '../job/outputs.ts';
import { ABSOLUTE_MM_LINE, motionLineKind, UNITS_LINE } from '../motionLines.ts';
import { NOT_VERIFIED, hasMore } from '../remainingMove.ts';
import { TYPED_TEXT } from '../typedNotice.ts';
import { w12 } from '@synthetos/safety';
import type { Expected, MotionCtx, PendingRead } from '../types.ts';
import { abandonMotion, onMotionTimer, type MotionDeps } from '../motion.ts';
import { onJobFault } from '../job/endings.ts';
import { jobActive, patchJob } from '../jobState.ts';
import type { Tx } from './transaction.ts';
import { OUTPUTS_MAY_BE_ON } from '../outputsDropped.ts';
import { unanswered } from '../stopNotice.ts';

interface RecoveryDeps {
  readonly MOTION_DEPS: MotionDeps;
  enterFault(t: Tx, cause: 'stopNotConfirmed', kind: 'integrity', detail: string, at: number): void;
}

// Travel recovery owns its stop. Job start, tool outputs and resume still
// fail closed in the job layer, then follow normal timeout handling.
export function onMotionTimeout(t: Tx, index: number, at: number, deps: RecoveryDeps): boolean {
  if (lostTravel(t, index, at, deps)) return true;
  const missed = t.s.expected[index] as Expected;
  if (missed.intent !== 'stopJob') onJobMotionTimeout(t, missed.line, at);
  return false;
}

// The fault path abandons the move and discards the entire queue. Preserve
// only the stop sequence, never a queued move or an unfinished job.
function lostTravel(t: Tx, index: number, at: number, deps: RecoveryDeps): boolean {
  const { motion, queue, base, expected } = t.s;
  const missed = expected[index] as Expected;
  if (!motion) return false;
  if (!travelOrClosing(motion, missed)) return false;
  const failure = motion.phase === 'finish' ? unanswered : w12();
  const outputsUnconfirmed = outputsAtRisk(motion, missed);
  const text = outputsUnconfirmed ? OUTPUTS_MAY_BE_ON : failure;
  const recovery = jobRecovery(t, { motion, missed, at, failure });
  if (recovery === 'jobLayer') return false;
  t.set({ expected: expected.map((e,i) => i === index ? { ...e, stopBarrier: true } : e) });
  const closing = motion.phase === 'finish' && recovery !== 'fullStop';
  // At confirmed rest do not inject a new feedhold behind the flush.
  if (closing) abandonMotion(t);
  deps.enterFault(t, 'stopNotConfirmed', 'integrity', failure, at);
  t.set({ notices: { ...t.s.notices, adviseEstop: t.s.notices.adviseEstop || outputsUnconfirmed, motion: { kind: 'failed', text, at, ...(outputsUnconfirmed ? { outputsPending: true as const, outputWarning: true as const } : {}) } } });
  if (closing) {
    resumeClosing(t, { motion, queue, base });
  } else {
    const stop = stopping(t, motion, at);
    if (recovery === 'fullStop') t.set({ base: 'STOPPING_JOB', motion: { ...stop, reason: 'stopJob' } });
    else t.set({ base, motion: stop });
    onMotionTimer(t, deps.MOTION_DEPS, at);
  }
  return true;
}

function jobRecovery(t: Tx,
  { motion, missed, at, failure }: { motion: MotionCtx; missed: Expected; at: number; failure: string }): 'fullStop' | 'jobLayer' | 'ordinary' {
  // The tool-change card is past the file drain. Only the jog's own
  // lines need a new stop, never a second flush for Stop job's tail.
  const changeJog = t.s.job?.phase === 'toolChange' && motion.op === 'jog' && missed.intent === 'jog';
  if (changeJog) {
    // The new stop below is this path's own: `false` keeps the job layer from beginning one.
    onJobFault(t, 'integrity', 'The machine did not answer a command.', at, false);
    patchJob(t, { phase: 'stopped', stopping: false });
    return 'fullStop';
  }
  if (jobActive(t.s)) {
    if (motion.phase !== 'finish' || motion.reason !== 'stopJob') return 'jobLayer';
    t.cancel('job');
    patchJob(t, { phase: 'stopped', stopping: false, endedAt: at, message: failure });
  }
  return 'ordinary';
}

function closingLine(line: PendingRead): boolean {
  return line.purpose === 'motion' && line.intent === 'stopJob' &&
    ['M9', 'G90', 'G90 G20'].includes(line.line!);
}

// §4.5b and OD-31. A new Stop can change the phase before the old reply
// expires. Only the pre-move restore is sent with the typedMove intent.
function travelOrClosing(ctx: MotionCtx, missed: Expected): boolean {
  if (!['jog', 'goToZero', 'typed', 'stop'].includes(ctx.op)) return false;
  if (missed.line === UNITS_LINE || missed.line === ABSOLUTE_MM_LINE) return false;
  return missed.intent !== 'typedMove' || motionLineKind(missed.line!) !== 'restore';
}

function stopping(t: Tx, ctx: MotionCtx, at: number): MotionCtx {
  const positionWarning = hasMore(ctx) ? TYPED_TEXT.stopped : NOT_VERIFIED;
  t.set({ live: { ...t.s.live, positionWarning } });
  const refusal = ctx.op === 'typed' ? positionWarning : ctx.refusal;
  return { ...ctx, refusal, lostAnswer: true, phase: 'hold', reason: ctx.reason ?? 'release',
    deadline: ctx.deadline ?? at + 3000, confirmed: 0, holdPolls: 0, steps: [], jog: null };
}

function outputsAtRisk(motion: MotionCtx, missed: Expected) {
  // A closing timeout bypasses dropQueue. Preserve an earlier failed output through a later G90 timeout.
  // So does the M5 or M9 of a Spindle off pressed just before the move (motion/stopOutputs.ts).
  const off = missed.intent === 'stopJob' || missed.intent === 'spindleOffNow';
  return motion.outputsUnconfirmed || (off && (missed.line === 'M5' || missed.line === 'M9'));
}

function resumeClosing(t: Tx, { motion, queue, base }: Pick<Tx['s'], 'queue' | 'base'> & { motion: MotionCtx }): void {
  const remaining = queue.filter(closingLine);
  // Only a missing M5 or M9 leaves another closing line behind it.
  if (remaining.length) t.set({ base, motion: { ...motion, outputsUnconfirmed: true, lostAnswer: true }, queue: remaining });
}
