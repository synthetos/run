/** @jsxImportSource preact */
/**
 * A job at a breakpoint (SAFETY H75): where it stands (W43), what the spindle does now, and its Resume. When the person
 * switched the spindle off there, the Resume is the tool change's button (toolResume.ts): it says "spindle on".
 */
import { w43 } from '@synthetos/safety';
import type { JobSnapshot, JobUi } from '../../jobUi.ts';
import type { LiveActions } from '../../model.ts';
import { PRESS_GUARD_MS } from '../../pressGuard.ts';
import { num, spindleState } from '../../spindleReadout.ts';
import { TOOL_RESUME_GUARD_MS, ToolResumeButton, toolResumeAnswer } from './toolResume.ts';
import { resumeFace, type SpindleBefore } from './toolResumeFace.ts';

const AS_IT_IS: SpindleBefore = { spindle: 'off', speed: null, restartsSpindle: false };
const before = (job: JobSnapshot): SpindleBefore =>
  ({ ...(job.stop?.spindleOff ?? AS_IT_IS), ...(job.stop?.spindleFollows === true ? { spindleFollows: true } : {}) });

const text = (job: JobSnapshot): string | null => job.stop === null ? null : w43({ line: job.stop.line });

export function BreakpointResume({ job, send }: { readonly job: JobSnapshot; readonly send: NonNullable<LiveActions['job']> }) {
  const off = job.stop?.spindleOff !== undefined || job.stop?.spindleFollows === true;
  // Its own key: when it starts to say "spindle on" it is a new button, and its first second counts from then.
  return <ToolResumeButton key={off ? 'spindle-on' : 'as-it-is'} tc={before(job)} send={send} action="job-resume"
    guardMs={off ? TOOL_RESUME_GUARD_MS : PRESS_GUARD_MS} />;
}

/** Why Resume is off, or why the last one came to nothing. */
export function breakpointNote(job: JobSnapshot): string | null {
  return toolResumeAnswer.value.note ?? resumeFace(before(job)).off ?? (job.message === text(job) ? null : job.message);
}

/** W43 as the heading of the job card: the two halves at its two ends. */
export function BreakpointHeading({ job }: { readonly job: JobSnapshot }) {
  const [stopped, line] = (text(job) ?? '').split(' · ');
  return <span class="breakpoint-head" role="status" data-safety="W43">
    <strong data-job="phase">{stopped}</strong><span class="sr-only"> · </span><span data-job="line">{line}</span>
  </span>;
}

/** What the board reports now; off and to be started again, the speed it starts with. */
export function SpindleWell({ job, ui }: { readonly job: JobSnapshot; readonly ui: JobUi }) {
  const { live, text: reported } = spindleState(ui.snapshot);
  const { spindle, restartsSpindle, speed } = before(job);
  const on = live?.spe === 1;
  const starts = live?.spe === 0 && spindle !== 'off' && !restartsSpindle ? speed : null;
  const rpm = on ? live.sps : starts;
  if (typeof rpm !== 'number') return <div><dt>Spindle</dt><dd data-job="spindle">{on ? 'On' : reported}</dd></div>;
  return <div>
    <dt><i class={`spindle-dot${on ? ' on' : ''}`} aria-hidden="true" />{on ? 'Spindle on' : 'Off · starts at'}</dt>
    <dd data-job="spindle">{num(rpm)} <small>rpm</small></dd>
  </div>;
}
