import { stopText, unanswered } from './stopNotice.ts';
import { DEFAULT_K } from '@synthetos/safety';
import type { SpindleAhead } from './job/holdTypes.ts';
import { spindleFollows } from './job/spindleFollows.ts';
import { forecastStartModes, startModesText } from './jobModes.ts';
import { cap, capLong, type JobView } from './snapshotCore.ts';
import { movedFromStop } from './stopPosition.ts';
import { toolZeroView } from './toolZero.ts';
import type { SessionState, JobState } from './types.ts';

export function jobView(state: SessionState, job: JobState): JobView {
  const total = job.lines.length;
  const reported = job.reportedLine;
  const running = job.startedAt !== null;
  const exec = running && reported != null && Number.isInteger(reported) && reported >= 1 && reported <= Math.max(job.next, 1) && reported <= total ? reported : null;
  const fileLine = (i: number): number | null => (i >= 0 && i < total ? (job.lines[i] as JobState['lines'][number]).sourceLine : null);
  let inFlight = 0;
  for (const e of state.expected) if (e.purpose === 'job' && !e.late) inFlight++;
  const tc = job.toolChange;
  const moved = movedFromStop({ ...state, job });
  const queuedLines = new Set(job.lines.slice(exec === null ? job.acked : exec - 1, job.next).map((l) => l.sourceLine));
  const active = ['running', 'draining', 'ending', 'pausing', 'paused', 'refused', 'outputsOff', 'toolChange', 'breakpoint', 'programStop', 'resuming'].includes(job.phase);
  return {
    id: job.id,
    name: cap(job.name),
    hash: job.hash,
    bytes: job.bytes,
    phase: job.phase,
    previousEnd: job.previousEnd,
    total,
    sent: job.next,
    acked: job.acked,
    free: job.free,
    inFlight,
    executing: exec === null ? null : { n: exec, line: fileLine(exec - 1) as number },
    sentThrough: job.next > 0 ? fileLine(job.next - 1) : null,
    ackedThrough: job.acked > 0 ? fileLine(job.acked - 1) : null,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    ...motionEstimates(job, exec, running),
    stop: job.stop === null ? null : { kind: job.stop.kind, line: fileLine(job.stop.index) as number, ...startsAgain(job, job.stop) },
    refused: job.refused === null ? null : { line: fileLine(job.refused.index) as number, status: job.refused.status, text: cap(job.refused.text) },
    toolChange: tc === null ? null : { line: fileLine(tc.index) as number, tool: tc.tool, spindle: tc.spindle, speed: tc.speed, mist: tc.mist, flood: tc.flood, restartsSpindle: tc.restartsSpindle, moved, zero: toolZeroView(state), ...zeroedHere(tc), ...followsHere(job, tc) },
    retryCheck: job.retryCheck === true,
    message: job.message === null ? null : capLong(jobMessage(state, job.message)),
    events: job.events.map((e) => ({ ...e, text: capLong(e.text) })),
    breakpoints: job.breakpoints,
    queuedBreakpoints: active ? job.breakpoints.filter((b) => queuedLines.has(b) && b !== fileLine(job.passed ?? -1)) : [],
    report: job.report,
    rxmFrom: job.rxmFrom,
    jobFlag: job.jobFlag,
    feedLimit: job.feedLimit,
    faultStopAt: job.faultStopAt,
    stoppedAt: job.stoppedAt ?? null,
    stopping: job.stopping,
    startModes: startModesText(forecastStartModes(state, job.startModes?.needs ?? [])),
  };
}

const zeroedHere = ({ zeroRead }: NonNullable<JobState['toolChange']>): { readonly zeroed?: true } => (zeroRead === true ? { zeroed: true } : {});

const followsHere = (job: JobState, { index, spindleAt }: SpindleAhead & { readonly index: number }): { readonly spindleFollows?: true } =>
  (spindleFollows(job, index, spindleAt) ? { spindleFollows: true } : {});

const startsAgain = (job: JobState, stop: NonNullable<JobState['stop']>) =>
  ({ ...(stop.spindleOff === undefined ? {} : { spindleOff: stop.spindleOff }), ...followsHere(job, stop) });

function jobMessage(state: SessionState, message: string) {
  return message === unanswered && state.motion?.outputsUnconfirmed && state.notices.motion?.outputWarning
    ? state.notices.motion.text : stopText(state, message);
}

function motionEstimates(job: JobState, exec: number | null, running: boolean) {
  const total = job.lines.length;
  const execIndex = exec === null ? 0 : exec - 1;
  let bound: number | null = exec === null ? null : 0;
  for (let i = execIndex; i < job.next && bound !== null; i++) {
    const m = job.lines[i]?.motion;
    if (m === null || m === undefined) continue;
    bound = m.boundMm === null ? null : bound + m.boundMm;
  }
  // moveSeconds uses v * DEFAULT_K to bound and split motion. Undo that
  // allowance for the run estimate only. Keep the queue estimate conservative.
  const secondsAt = (i: number): number => job.secondsFrom[Math.min(Math.max(i, 0), total)] ?? 0;
  return {
    totalSeconds: secondsAt(0) * DEFAULT_K,
    remainingSeconds: !running ? secondsAt(0) * DEFAULT_K : exec === null ? null : secondsAt(execIndex) * DEFAULT_K,
    queuedSeconds: !running ? 0 : exec === null ? null : Math.max(0, secondsAt(execIndex) - secondsAt(job.next)),
    queuedBoundMm: running ? bound : 0,
  };
}
