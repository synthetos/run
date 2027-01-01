import { BreakpointHeading } from './run/breakpointStop.tsx';
import { RunningPanel, type StatusFacts } from './run/RunningPanel.tsx';
import { FinishedPanel } from './run/FinishedPanel.tsx';
import { DoneCard } from './run/DoneCard.tsx';
/**
 * The Run job card while a job runs or after it ended (SAFETY §4.4a): progress, elapsed and remaining time
 * (estimates), the line executing, actual against programmed feed, and Pause, Resume and Stop job, which are
 * never gated.
 *
 * While the job is paused, Resume sits at the top of the card, under the phase, with the spindle's state in
 * words (first-time walk 2026-11-08, B2): at the bottom of the narrow card it was below the fold. It sends the
 * same session request as the machine strip's Resume; the session decides it again.
 *
 * A job that ended early (Stop job, Spindle off, a fault) holds its progress and line where the board was when it
 * ended, and the bar says Stopped (first-time walk 2026-11-08, S7): the board's later reports used to move it on
 * to the last line queued, so a stopped job read "100 %" and "34 of 34".
 */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { STOP_TEXT, w2Label, w37 } from '@synthetos/safety';
import { ContextHelp } from '../../shell/ContextHelp.tsx';
import { signalText } from '../../shell/signal.tsx';
import type { WorkspaceModel } from '../model.ts';
import { jobUi, PHASE_TEXT, type JobSnapshot, type JobUi } from '../jobUi.ts';
import { jobLocation, jobProgress, showHoldHelp, type JobProgress } from './jobStatusProgress.ts';
import { liftResultInFull } from '../safeZText.ts';
import { feedUnits } from '../spindleReadout.ts';
import { pressHandlers } from '../pressAction.ts';

/** Pause and Stop job: the same calls as the machine strip's buttons (never gated; absent in the prerendered page). */
export interface StopHooks {
  readonly onPause?: () => void;
  readonly onStopJob?: () => void;
}

/** True while the job can still move the machine (Pause and Stop job are shown). */
export function jobActive(job: JobSnapshot): boolean {
  return !['ready', 'blocked', 'loading', 'done', 'stopped', 'failed'].includes(job.phase);
}

/**
 * The paused job's Resume row, at the top of the card; `help` sits beside the words it explains. Only the words are a
 * live region, so neither the help's copy nor the button is read out as news (review RA-S1).
 */
function resumeRow(spindleOn: boolean, onResume: () => void, help: ComponentChild): ComponentChild {
  return h(
    'div',
    { class: 'job-resume-row', 'data-job': 'resume-row' },
    h('span', null, h('span', { role: 'status' }, spindleOn ? STOP_TEXT.pausedSpindleOn : STOP_TEXT.paused), help === null ? null : ' ', help),
    h('button', { type: 'button', class: 'small primary', 'data-machine-control': 'resume', onClick: onResume }, 'Resume'),
  );
}

function jobHeading(job: JobSnapshot, { stopped, pct, line }: JobProgress, help: ComponentChild): ComponentChild {
  const phase = h('strong', { 'data-job': 'phase' }, PHASE_TEXT[job.phase] ?? job.phase);
  return h(
    'div',
    { class: 'job-status-head' },
    ...(job.phase === 'breakpoint' ? [h(BreakpointHeading, { job })] : [
      help === null ? phase : h('span', null, phase, ' ', help),
      jobActive(job) && line ? h('span', { 'data-job': 'line' }, line) : null,
    ]),
    pct === null ? null : h('span', { class: 'job-pct', 'data-job': 'pct' }, stopped ? `stopped at ${pct}%` : `${pct}%`),
  );
}

/** Whether Pause stops the spindle and coolant. Never a line of its own (owner: no lone "?"). */
function holdHelp(job: JobSnapshot, s: JobUi['snapshot']): ComponentChild {
  return showHoldHelp(job, s) ? h(ContextHelp, { id: 'hold-outputs', label: 'About Pause and Resume' }, 'The board settings decide whether Pause stops the spindle and coolant. Resume may restart them and wait for spindle spin-up before moving.') : null;
}

function progressBar({ stopped, pct }: JobProgress): ComponentChild {
  if (pct === null) return null;
  return h('div', { class: `job-progress${stopped ? ' stopped' : ''}`, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct, ...(stopped ? { 'aria-valuetext': `Stopped at ${pct}%`, 'data-stopped': 'true' } : {}) }, h('i', { style: { width: `${pct}%` } }));
}

function hasStopWarning(job: JobSnapshot): boolean {
  return job.phase === 'programStop' || job.phase === 'breakpoint' || (job.phase === 'refused' && job.refused !== null);
}

function jobMessage(job: JobSnapshot, note: string | null, repeated: string | null, lift: string | null = null): ComponentChild {
  const message = note ?? job.message;
  if (message === repeated) return null;
  if (job.phase === 'toolChange' && job.toolChange && message === w37()) return null;
  // W17 and W38 are already on the stop card, W43 is the heading. Keep any separate action error.
  if (note === null && hasStopWarning(job)) return null;
  return message === null ? null : h('p', { class: `job-message${job.phase === 'failed' ? ' danger' : ''}`, 'data-job': 'message', role: job.phase === 'failed' ? 'alert' : 'status' },
    ...signalText(message), ...(lift === null ? [] : [h('br', null), lift]));
}

/** Where Z is after Stop job, whole: the strip has no room for it. */
function liftNote(job: JobSnapshot, s: JobUi['snapshot']): string | null {
  return job.phase === 'stopped' && s !== null ? liftResultInFull(s) : null;
}

export function jobControls(onPause: StopHooks['onPause'], onStopJob: StopHooks['onStopJob']): ComponentChild {
  return h(
    'div',
    { class: 'job-controls' },
    h('button', { type: 'button', class: 'small', 'data-machine-control': 'job-pause', title: 'Feedhold: decelerates and pauses motion', ...(onPause === undefined ? { disabled: true } : pressHandlers('job-pause', onPause)) }, w2Label()),
    h('button', { type: 'button', class: 'small danger', 'data-machine-control': 'job-stop', ...(onStopJob === undefined ? { disabled: true } : pressHandlers('job-stop', onStopJob)) }, STOP_TEXT.stopJob),
  );
}

// H71: the controller may continue through the queue. Use the same frozen execution report as Live job.
function lostDuringJob(ui: JobUi): boolean {
  return ui.job?.phase === 'failed' && ui.snapshot?.overlays.includes('LOST') === true;
}

function lostStatus(job: JobSnapshot): ComponentChild {
  const { at } = jobLocation(job);
  const line = at === null ? 'No line reported' : `Last reported file line ${at.line}`;
  return h('section', { class: 'job-status phase-failed', 'data-job': 'status', 'data-phase': job.phase, 'aria-label': 'Job' },
    h('div', { class: 'job-status-grid' },
      h('strong', { 'data-job': 'phase' }, 'Connection lost'),
      h('span', { 'data-job': 'line' }, line),
      h('p', { class: 'job-message danger', 'data-job': 'message', role: 'alert' }, 'The machine may keep running what it had queued.')));
}

/** The endings with a card of their own: the link went away, or the whole file ran. */
function endedCard(ui: JobUi, job: JobSnapshot): ComponentChild {
  if (lostDuringJob(ui)) return lostStatus(job);
  return job.phase === 'done' ? h(DoneCard, { job, ui }) : null;
}

/** A job that has ended stays so while its file is checked again (after Home): its result is kept meanwhile. */
export function receiptJob(job: JobSnapshot | null): JobSnapshot | null {
  return job?.phase === 'loading' && job.previousEnd ? { ...job, phase: job.previousEnd } : job;
}

/** Progress, time, the line, the feed, and Pause / Resume / Stop job (never gated). */
export function JobStatus({ model, onPause, onStopJob, facts, compact, footer }: { footer?: boolean; compact?: boolean; facts?: StatusFacts["facts"]; readonly model: WorkspaceModel | null } & StopHooks): ComponentChild {
  const view = model?.live.value ?? null;
  const ui = jobUi(view);
  const job = receiptJob(ui.job);
  const actions = model?.actions.value ?? null;
  if (job === null || job.startedAt === null) return null;
  const s = ui.snapshot;
  const ended = endedCard(ui, job);
  if (ended !== null) return ended;
  const controls = !footer && jobActive(job) ? jobControls(onPause, onStopJob) : null;
  if (compact && job.phase === 'toolChange') return h('section', { class:'job-status tool-safety', 'data-job':'status' },
    jobMessage(job, null, null), controls);
  const progress = jobProgress(job);
  const help = holdHelp(job, s);
  const card = (resume: (() => void) | null, note: string | null) => h(
    'section',
    { class: `job-status phase-${job.phase}`, 'data-job': 'status', 'data-phase': job.phase, 'aria-label': 'Job' },
    // The section is the size container (job-status.css); this grid inside it is what the width rearranges.
    h(
      'div',
      { class: 'job-status-grid' },
      jobHeading(job, progress, resume === null ? help : null),
      resume === null ? null : resumeRow(s?.live.spe === 1, resume, help),
      progressBar(progress),
      h(jobActive(job) ? RunningPanel : FinishedPanel, { job, ui, line: progress.line, units: feedUnits(view), facts }),
      job.phase === 'failed' && model?.startAsking.value === true ? null : jobMessage(job, note, resume === null ? null : s?.live.spe === 1 ? STOP_TEXT.pausedSpindleOn : STOP_TEXT.paused, liftNote(job, s)),
      controls,
    ),
  );
  const send = actions?.job;
  if (job.phase !== 'paused' || send === undefined) return card(null, null);
  return h(PausedCard, { key: job.startedAt, card, request: () => send({ op: 'resume', skip: false, spindleRestart: false }) });
}

/** Unmount when the pause ends so a late reply cannot describe another pause. */
function PausedCard({ request, card }: {
  readonly request: () => Promise<string | null>;
  readonly card: (resume: () => void, note: string | null) => ComponentChild;
}): ComponentChild {
  const [note, setNote] = useState<string | null>(null);
  return card(() => request().then(setNote), note);
}
