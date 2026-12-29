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
import { duration, jobUi, PHASE_TEXT, type JobSnapshot, type JobUi } from '../jobUi.ts';
import { feedText, jobLocation, jobProgress, showHoldHelp, type JobProgress } from './jobStatusProgress.ts';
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

/** The paused job's Resume row, at the top of the card. */
function resumeRow(spindleOn: boolean, onResume: () => void): ComponentChild {
  return h(
    'div',
    { class: 'job-resume-row', 'data-job': 'resume-row', role: 'status' },
    h('span', null, spindleOn ? STOP_TEXT.pausedSpindleOn : STOP_TEXT.paused),
    h('button', { type: 'button', class: 'small primary', 'data-machine-control': 'resume', onClick: onResume }, 'Resume'),
  );
}

function jobHeading(job: JobSnapshot, { stopped, pct }: JobProgress): ComponentChild {
  return h(
    'div',
    { class: 'job-status-head' },
    h('strong', { 'data-job': 'phase' }, PHASE_TEXT[job.phase] ?? job.phase),
    pct === null ? null : h('span', { class: 'job-pct', 'data-job': 'pct' }, stopped ? `stopped at ${pct}%` : `${pct}%`),
  );
}

function progressBar({ stopped, pct }: JobProgress): ComponentChild {
  if (pct === null) return null;
  return h('div', { class: `job-progress${stopped ? ' stopped' : ''}`, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct, ...(stopped ? { 'aria-valuetext': `Stopped at ${pct}%`, 'data-stopped': 'true' } : {}) }, h('i', { style: { width: `${pct}%` } }));
}

function jobFacts(job: JobSnapshot, ui: JobUi, line: string | null, units: string): ComponentChild {
  return h(
    'dl',
    { class: 'job-facts' },
    line === null ? null : h('div', null, h('dt', null, 'Line'), h('dd', { 'data-job': 'line' }, line)),
    h('div', null, h('dt', null, 'Elapsed'), h('dd', { 'data-job': 'elapsed' }, ui.elapsedMs === null ? 'Not started' : duration(ui.elapsedMs / 1000))),
    h('div', null, h('dt', null, 'Remaining'), h('dd', { 'data-job': 'remaining' }, !jobActive(job) ? 'Not running' : job.executing === null || job.remainingSeconds === null ? 'Unknown' : `about ${duration(job.remainingSeconds)} (estimate)`)),
    h('div', null, h('dt', null, 'Feed, actual / programmed'), h('dd', { 'data-job': 'feed' }, feedText(ui.snapshot, units))),
  );
}

function jobMessage(job: JobSnapshot, note: string | null): ComponentChild {
  const message = note ?? job.message;
  if (job.phase === 'toolChange' && job.toolChange && message === w37()) return null;
  return message === null ? null : h('p', { class: `job-message${job.phase === 'failed' ? ' danger' : ''}`, 'data-job': 'message', role: job.phase === 'failed' ? 'alert' : 'status' }, ...signalText(message));
}

function jobControls(onPause: StopHooks['onPause'], onStopJob: StopHooks['onStopJob']): ComponentChild {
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

/** Progress, time, the line, the feed, and Pause / Resume / Stop job (never gated). */
export function JobStatus({ model, onPause, onStopJob }: { readonly model: WorkspaceModel | null } & StopHooks): ComponentChild {
  const view = model?.live.value ?? null;
  const ui = jobUi(view);
  const job = ui.job;
  const actions = model?.actions.value ?? null;
  if (job === null || job.startedAt === null) return null;
  const s = ui.snapshot;
  if (lostDuringJob(ui)) return lostStatus(job);
  const progress = jobProgress(job);
  const card = (resume: (() => void) | null, note: string | null) => h(
    'section',
    { class: `job-status phase-${job.phase}`, 'data-job': 'status', 'data-phase': job.phase, 'aria-label': 'Job' },
    // The section is the size container (job-status.css); this grid inside it is what the width rearranges.
    h(
      'div',
      { class: 'job-status-grid' },
      jobHeading(job, progress),
      resume === null ? null : resumeRow(s?.live.spe === 1, resume),
      progressBar(progress),
      jobFacts(job, ui, progress.line, feedUnits(view)),
      showHoldHelp(job, s) ? h(ContextHelp, { id: 'hold-outputs', label: 'About Pause and Resume' }, 'The board settings decide whether Pause stops the spindle and coolant. Resume may restart them and wait for spindle spin-up before moving.') : null,
      jobMessage(job, note),
      jobActive(job) ? jobControls(onPause, onStopJob) : null,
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
