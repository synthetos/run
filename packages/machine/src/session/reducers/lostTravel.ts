import { w12 } from '@synthetos/safety';
import type { Expected, MotionCtx, PendingRead } from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import type { Tx } from './transaction.ts';

import { unanswered } from '../stopNotice.ts';

// The fault path abandons the move and discards the entire queue. Preserve
// only the stop sequence, never a queued move or an unfinished job.
export function lostTravel(t: Tx, index: number, at: number, deps: ReducerDeps): boolean {
  const { motion, queue, base, expected } = t.s;
  const missed = expected[index] as Expected;
  if (missed.purpose !== 'motion' || !motion) return false;
  if (!['jog', 'goToZero', 'typed', 'stop'].includes(motion.op)) return false;
  const failure = motion.phase === 'finish' || motion.stoppedReport ? unanswered : w12();
  if (deps.features.jobActive?.(t.s)) {
    // Only the final Stop job lines have already passed the rest barrier.
    // A tool change or resume failure still belongs to the job fault path.
    if (motion.phase !== 'finish' || motion.reason !== 'stopJob') return false;
    const job = t.s.job!;
    t.cancel('job');
    t.set({ job: { ...job, phase: 'stopped', stopping: false, endedAt: at, message: failure } });
  }
  t.set({ expected: expected.map((e,i) => i === index ? { ...e, stopBarrier: true } : e) });
  const closing = motion.phase === 'finish';
  // At confirmed rest do not inject a new feedhold behind the flush.
  if (closing) deps.features.abandonMotion?.(t);
  deps.enterFault(t, 'stopNotConfirmed', 'integrity', failure, at);
  t.set({ notices: { ...t.s.notices, motion: { kind: 'failed', text: failure, at } } });
  if (closing) {
    const remaining = queue.filter(closingLine);
    if (remaining.length) t.set({ base, motion: { ...motion, lostAnswer: true }, queue: remaining });
  } else {
    t.set({ base, motion: stopping(motion, at) });
    deps.features.onMotionTimer?.(t, deps.MOTION_DEPS, at);
  }
  return true;
}

function closingLine(line: PendingRead): boolean {
  return line.purpose === 'motion' && line.intent === 'stopJob' &&
    ['M9', 'G90', 'G90 G20'].includes(line.line!);
}

function stopping(ctx: MotionCtx, at: number): MotionCtx {
  return { ...ctx, lostAnswer: true, phase: 'hold', reason: ctx.reason ?? 'release',
    deadline: ctx.deadline ?? at + 3000, confirmed: 0, holdPolls: 0, steps: [], jog: null };
}
