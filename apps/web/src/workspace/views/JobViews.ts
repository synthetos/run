import { lineText } from '../../gcode-worker/lines.ts';
import { currentFile } from '../fileBridge.ts';
import type { FileFacts } from '../../gcode-worker/fileFacts.ts';
import { ToolChangePanel } from './run/ToolChangePanel.tsx';
import { toolDisplayName } from '../tools/displayName.ts';
/**
 * Phase 3 jobs in the Run view (owner 2026-11-02; SAFETY §4.4a, H70-H78):
 *
 * - The Run step's "Ready to start?" list and Start are in ../run/RunPanel.ts (owner, 2026-11-09).
 * - `JobStatus` (JobStatusCard.ts, re-exported here): the job card while a job runs or after it ended.
 * - `JobStopCard`: what to do at a stop: the tool-change card (W37, C35), a refused line (W38, C33), a
 *   breakpoint (W43), a program stop (W17), a reset (W40).
 *
 * Without a LIVE jobs session every control is disabled and says why. The page never decides that the machine
 * moved: the session decides every request again.
 */
import { h, type ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { STOP_TEXT, c33, w37 } from '@synthetos/safety';
import { ContextHelp } from '../../shell/ContextHelp.tsx';
import { signalText } from '../../shell/signal.tsx';
import { runTools } from '../run/reviewedRun.ts';
import type { LiveActions, WorkspaceModel } from '../model.ts';
import { ConfirmCard } from '../ui.ts';
import { jobUi, type JobSnapshot, type JobUi } from '../jobUi.ts';
import type { StopHooks } from './JobStatusCard.ts';
import { pressHandlers } from '../pressAction.ts';
import { ProgramStopWarning } from './run/ProgramStopWarning.tsx';
import { BreakpointHeading, BreakpointResume, breakpointNote } from './run/breakpointStop.tsx';
import { ToolResumeButton, dropToolRefusal, newToolStop, toolResumeAnswer } from './run/toolResume.ts';
import { resumeFace, resumeWay } from './run/toolResumeFace.ts';

export { JobStatus, type StopHooks } from './JobStatusCard.ts';

function toolName(n: number | null, short = false): string {
  if (n === null) return 'the next tool';
  const t = runTools.value.find((x) => x.number === n);
  if (!t) return `T${n} (not in your library)`;
  const name = toolDisplayName(t.tool);
  const diameter = t.tool.geometry.diameter+' mm';
  return 'T'+n+', '+name+(short && name.includes(diameter) ? '' : ' ('+diameter+')');
}

/** A new zero was read back: why Resume was refused before it is over, and Resume judges the new one afresh. */
function useReadBack(s: JobUi['snapshot'], clear: () => void): void {
  const change = s?.notices.change;
  const at = change?.kind === 'done' ? change.at : null;
  useEffect(() => { if (at !== null) clear(); }, [at]);
}

/** What to do at a stop point: tool change, refused line, breakpoint, program stop. */
export function JobStopCard({ model, onZeroZ, onStopJob, facts, compact = false }: { compact?: boolean; facts?: FileFacts | undefined; readonly model: WorkspaceModel | null; readonly onZeroZ?: (() => void) | undefined } & StopHooks): ComponentChild {
  const view = model?.live.value ?? null;
  const ui = jobUi(view);
  const job = ui.job;
  const send = model?.actions.value?.job;
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    setAsking(false);
    newToolStop();
    setNote(null);
  }, [job?.phase]);
  useReadBack(ui.snapshot, dropToolRefusal);
  if (job === null || send === undefined) return null;
  const s = ui.snapshot;
  const resume = (skip: boolean): void => {
    setAsking(false);
    void send({ op: 'resume', skip, spindleRestart: false }).then(setNote);
  };
  if (job.phase === 'toolChange' && job.toolChange !== null) {
    const source = changeLine(job.hash, job.toolChange.line, onZeroZ !== undefined);
    return toolChangeCard({ compact, source, tc: job.toolChange, s, facts, onZeroZ, send });
  }
  if (job.phase === 'refused' && job.refused !== null) {
    return refusedCard(job.refused, job.message, { asking, setAsking, resume, note, onStopJob, compact });
  }
  if (job.phase === 'programStop') return programStopCard({ resume, onStopJob, note, compact });
  // On the Run step the job card's heading and the fixed footer say it all (run/breakpointStop.tsx).
  return compact ? breakpointCard(job, send, onStopJob) : null;
}

interface StopState {
  /** Skip line was pressed and C33 is open. */
  asking: boolean;
  setAsking(value: boolean): void;
  resume(skip: boolean): void;
  note: string | null;
}

interface ToolStop {
  compact: boolean;
  source: string;
  facts: FileFacts | undefined;
  tc: NonNullable<JobSnapshot['toolChange']>;
  s: JobUi['snapshot'];
  onZeroZ: (() => void) | undefined;
  send: NonNullable<LiveActions['job']>;
}

function changeLine(hash: string, line: number, advanced: boolean) {
  const file = currentFile.value?.preview;
  if (advanced && file && file.hash === hash && line > 0 && line <= file.spans.length / 2) {
    const source = lineText(file.bytes, file.spans, line-1).trim();
    if (source) return line+': '+source;
  }
  return 'Tool change at line '+line;
}

function reportedTool(number: number | null | undefined) {
  if (number === 0) return 'None reported';
  return number ? toolName(number,true)+' (reported)' : 'Not reported';
}

function movedText(moved: boolean | null) {
  if (moved === null) return 'Not reported';
  return moved ? 'Yes: Resume returns at a safe height first' : 'No';
}

/** The tool to put in. Pointing at it, or a tap, says what Resume does before the job goes on. It opens upward, clear of W37. */
function nextTool(tc: ToolStop['tc']): ComponentChild {
  const name = toolName(tc.tool, true);
  return h('span', { 'data-job': 'tool-next' }, h(ContextHelp, { id: 'tool-way-help', label: name, trigger: name }, resumeWay(tc)));
}

function toolChangeCard({ compact, source, tc, s, facts, onZeroZ, send }: ToolStop): ComponentChild {
  const reported = s?.live.tool;
  return h(
    'section',
    { class: 'job-stop tool-change', 'data-job': 'tool-change', 'aria-label': 'Tool change' },
    h('h2', null, 'Put in ', nextTool(tc), '.'),
    h('p', { class: 'motion-warning', 'data-safety': 'W37', role: 'alert' }, ...signalText(w37())),
    compact ? null : h(ToolChangePanel, { tool:tc.tool, facts, advanced:onZeroZ !== undefined, zeroOff: tc.zero?.refusal ?? null, zeroed: tc.zeroed === true }),
    compact ? null : h(
      'dl',
      { class: 'job-facts' },
      h('div', null, h('dt', null, 'Current tool'), h('dd', { 'data-job': 'tool-current' }, reportedTool(reported))),
      h('div', null, h('dt', null, 'Next line'), h('dd', { 'data-job':'line' }, source)),
      h('div', null, h('dt', null, 'Spindle'), h('dd', { 'data-job': 'tool-spindle' }, s?.live.spe === 0 ? (onZeroZ ? 'Stopped (Run sent M5 and M9)' : 'Stopped') : 'Run sent M5 and M9: wait until it has stopped')),
      h('div', null, h('dt', null, 'Moved'), h('dd', { 'data-job': 'tool-moved' }, movedText(tc.moved))),
    ),
    toolControls({ compact, tc, send }, tc.zero?.refusal ? undefined : onZeroZ),
    h('p', { class: 'unavailable tool-reason', role: 'status' }, toolResumeAnswer.value.note ?? resumeFace(tc).off),
  );
}

/** Re-zero Z… (Advanced, where Z can be zeroed). On the Run step Resume is in the panel's fixed footer (toolResume.ts); the compact card keeps its own. */
function toolControls({ compact, tc, send }: Pick<ToolStop, 'compact' | 'tc' | 'send'>, onZeroZ: (() => void) | undefined): ComponentChild {
  if (onZeroZ === undefined && !compact) return null;
  return h(
    'div',
    { class: 'job-controls' },
    onZeroZ === undefined ? null : h('button', { type: 'button', class: 'small', 'data-machine-control': 'zero', 'data-action': 'tool-zero-z', onClick: onZeroZ }, 'Re-zero Z…'),
    compact ? h(ToolResumeButton, { tc, send }) : null,
  );
}

function refusedCard(r: NonNullable<JobSnapshot['refused']>, message: JobSnapshot['message'],
  { asking, setAsking, resume, note, onStopJob, compact }: StopState & { compact: boolean; onStopJob: StopHooks['onStopJob'] }): ComponentChild {
  return h(
    'section',
    { class: 'job-stop refused', 'data-job': 'refused', 'aria-label': 'Refused line' },
    h('h2', null, `Line ${r.line} was refused`),
    h('p', { class: 'motion-warning', 'data-safety': 'W38', role: 'alert' }, ...signalText(message ?? '')),
    h('pre', { class: 'job-line', 'data-job': 'refused-line' }, r.text),
    h(
      'div',
      { class: 'job-controls' },
      compact && stopJobButton(onStopJob),
      h('button', { type: 'button', class: 'small', 'data-machine-control': 'resume', 'data-action': 'skip-line', onClick: () => setAsking(true) }, 'Skip line and continue…'),
    ),
    asking ? h(ConfirmCard, { text: c33({ line: r.line, text: r.text }), confirm: 'Skip line and continue', safety: 'C33', onCancel: () => setAsking(false), onConfirm: () => resume(true) }) : null,
    note === null ? null : h('p', { class: 'unavailable', role: 'status' }, note),
  );
}

const stopJobButton = (onStopJob: StopHooks['onStopJob']): ComponentChild =>
  h('button', { type: 'button', class: 'small danger', 'data-machine-control': 'job-stop', ...(onStopJob === undefined ? { disabled: true } : pressHandlers('job-stop', onStopJob)) }, STOP_TEXT.stopJob);

function programStopCard({ resume, onStopJob, note, compact }: Pick<StopState, 'resume' | 'note'> & { onStopJob: StopHooks['onStopJob']; compact: boolean }): ComponentChild {
  return h(
    'section',
    { class: 'job-stop programStop', 'data-job': 'programStop', 'aria-label': 'Program stop' },
    h(ProgramStopWarning, null),
    compact && h(
      'div',
      { class: 'job-controls' },
      h('button', { type: 'button', class: 'small primary', 'data-machine-control': 'resume', 'data-action': 'job-resume', onClick: () => resume(false) }, 'Resume'),
      stopJobButton(onStopJob),
    ),
    note === null ? null : h('p', { class: 'unavailable', role: 'status' }, note),
  );
}

/** Beside the other steps, where the job card is not shown. */
function breakpointCard(job: JobSnapshot, send: NonNullable<LiveActions['job']>, onStopJob: StopHooks['onStopJob']): ComponentChild {
  if (job.phase !== 'breakpoint') return null;
  return h(
    'section',
    { class: 'job-stop breakpoint', 'data-job': 'breakpoint', 'aria-label': 'Breakpoint' },
    h('div', { class: 'job-status-head' }, h(BreakpointHeading, { job })),
    h('div', { class: 'job-controls' }, h(BreakpointResume, { job, send }), stopJobButton(onStopJob)),
    h('p', { class: 'unavailable', role: 'status' }, breakpointNote(job)),
  );
}
