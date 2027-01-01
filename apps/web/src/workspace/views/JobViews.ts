import { ContextHelp } from '../../shell/ContextHelp.tsx';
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
 * - `JobStopCard`: what to do at a stop: the tool-change card (W37, C34, C35), a refused line (W38, C33), a
 *   breakpoint (W43), a program stop (W17), a reset (W40).
 *
 * Without a LIVE jobs session every control is disabled and says why. The page never decides that the machine
 * moved: the session decides every request again.
 */
import { h, type ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { STOP_TEXT, c33, c34, c35, w37 } from '@synthetos/safety';
import { signalText } from '../../shell/signal.tsx';
import { runTools } from '../run/reviewedRun.ts';
import type { WorkspaceModel } from '../model.ts';
import { ConfirmCard } from '../ui.ts';
import { jobUi, type JobSnapshot, type JobUi } from '../jobUi.ts';
import type { StopHooks } from './JobStatusCard.ts';
import { pressHandlers } from '../pressAction.ts';
import { ProgramStopWarning } from './run/ProgramStopWarning.tsx';
import { ToolResumeButton, toolResumeAsked } from './run/toolResume.ts';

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
  const [asking, setAsking] = useState<'resume' | 'skip' | null>(null);
  const [restart, setRestart] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    setAsking(null);
    toolResumeAsked.value = false;
    setRestart(false);
    setNote(null);
  }, [job?.phase]);
  useReadBack(ui.snapshot, () => setNote(null));
  if (job === null || send === undefined) return null;
  const s = ui.snapshot;
  const resume = (skip: boolean, spindleRestart: boolean): void => {
    setAsking(null);
    toolResumeAsked.value = false;
    void send({ op: 'resume', skip, spindleRestart }).then(setNote);
  };
  if (job.phase === 'toolChange' && job.toolChange !== null) {
    const source = changeLine(job.hash, job.toolChange.line, onZeroZ !== undefined);
    return toolChangeCard({ compact, source, tc: job.toolChange, s, facts, onZeroZ, asking, setAsking, restart, setRestart, resume, note });
  }
  if (job.phase === 'refused' && job.refused !== null) {
    return refusedCard(job.refused, job.message, { asking, setAsking, resume, note, onStopJob, compact });
  }
  if (job.phase === 'breakpoint' || job.phase === 'programStop') {
    return pauseCard(job, { resume, onStopJob, note, compact });
  }
  return null;
}

interface StopState {
  asking: 'resume' | 'skip' | null;
  setAsking(value: StopState['asking']): void;
  resume(skip: boolean, spindleRestart: boolean): void;
  note: string | null;
}

interface ToolStop extends StopState {
  compact: boolean;
  source: string;
  facts: FileFacts | undefined;
  tc: NonNullable<JobSnapshot['toolChange']>;
  s: JobUi['snapshot'];
  onZeroZ: (() => void) | undefined;
  restart: boolean;
  setRestart(value: boolean): void;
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

function toolChangeCard({ compact, source, tc, s, facts, onZeroZ, restart, setRestart, resume, note }: ToolStop): ComponentChild {
  const name = toolName(tc.tool, true);
  const spindle = s?.live.spe === 0 ? (onZeroZ ? 'Stopped (Run sent M5 and M9)' : 'Stopped') : 'Run sent M5 and M9: wait until it has stopped';
  const details = compact ? name : h(ContextHelp, { id: 'change-facts', label: name, trigger: name },
    toolFact('Current tool', 'tool-current', reportedTool(s?.live.tool)),
    toolFact('Next line', 'line', source),
    toolFact('Spindle', 'tool-spindle', spindle),
    toolFact('Moved', 'tool-moved', movedText(tc.moved)));
  return h(
    'section',
    { class: 'job-stop tool-change', 'data-job': 'tool-change', 'aria-label': 'Tool change' },
    h('h2', null, 'Put in ', h('span', { 'data-job':'tool-next' }, details), '.'),
    h('p', { class: 'motion-warning', 'data-safety': 'W37', role: 'alert' }, ...signalText(w37())),
    compact ? null : h(ToolChangePanel, { tool:tc.tool, facts, advanced:onZeroZ !== undefined, zeroOff: tc.zero?.refusal ?? null, zeroed: tc.zeroed === true }),
    toolControls(compact, tc.zero?.refusal ? undefined : onZeroZ),
    toolResumeAsked.value ? resumeConfirm(tc, { restart, setRestart, resume }) : null,
    h('p', { class: 'unavailable tool-reason', role: 'status' }, note),
  );
}

function toolFact(label: string, id: string, value: ComponentChild) {
  return h('span', { class: 'tool-fact' }, h('span', null, label), h('span', { 'data-job': id }, value));
}

/** Re-zero Z… (Advanced, where Z can be zeroed). On the Run step Resume… is in the panel's fixed footer (toolResume.ts); the compact card keeps its own. */
function toolControls(compact: boolean, onZeroZ: (() => void) | undefined): ComponentChild {
  if (onZeroZ === undefined && !compact) return null;
  return h(
    'div',
    { class: 'job-controls' },
    onZeroZ === undefined ? null : h('button', { type: 'button', class: 'small', 'data-machine-control': 'zero', 'data-action': 'tool-zero-z', onClick: onZeroZ }, 'Re-zero Z…'),
    compact ? h(ToolResumeButton, null) : null,
  );
}

/** C34, with C35 when the spindle was on and the file does not start it again. */
function resumeConfirm(tc: ToolStop['tc'], { restart, setRestart, resume }: Pick<ToolStop, 'restart' | 'setRestart' | 'resume'>): ComponentChild {
  const needsRestart = tc.spindle !== 'off' && !tc.restartsSpindle && tc.speed !== null;
  return h(
    ConfirmCard,
    { text: c34({ tool: toolName(tc.tool), line: tc.line }), confirm: 'Resume', safety: 'C34', onCancel: () => { toolResumeAsked.value = false; }, onConfirm: () => resume(false, needsRestart && restart) },
    needsRestart
      ? h('label', { class: 'job-tick', 'data-safety': 'C35' }, h('input', { type: 'checkbox', checked: restart, 'data-job': 'confirm-restart', onChange: (e: Event) => setRestart((e.currentTarget as HTMLInputElement).checked) }), c35({ direction: tc.spindle === 'ccw' ? 'M4' : 'M3', rpm: tc.speed as number }))
      : null,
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
      compact && h('button', { type: 'button', class: 'small danger', 'data-machine-control': 'job-stop', ...(onStopJob === undefined ? { disabled: true } : pressHandlers('job-stop', onStopJob)) }, STOP_TEXT.stopJob),
      h('button', { type: 'button', class: 'small', 'data-machine-control': 'resume', 'data-action': 'skip-line', onClick: () => setAsking('skip') }, 'Skip line and continue…'),
    ),
    asking === 'skip' ? h(ConfirmCard, { text: c33({ line: r.line, text: r.text }), confirm: 'Skip line and continue', safety: 'C33', onCancel: () => setAsking(null), onConfirm: () => resume(true, false) }) : null,
    note === null ? null : h('p', { class: 'unavailable', role: 'status' }, note),
  );
}

function pauseCard(job: JobSnapshot, { resume, onStopJob, note, compact }: Pick<StopState, 'resume' | 'note'> & { onStopJob: StopHooks['onStopJob']; compact: boolean }): ComponentChild {
  return h(
    'section',
    { class: `job-stop ${job.phase}`, 'data-job': job.phase, 'aria-label': job.phase === 'breakpoint' ? 'Breakpoint' : 'Program stop' },
    job.phase === 'breakpoint' ? h('p', { class: 'job-message', 'data-safety': 'W43', role: 'status' }, ...signalText(job.message ?? '')) : h(ProgramStopWarning, null),
    compact && h(
      'div',
      { class: 'job-controls' },
      h('button', { type: 'button', class: 'small primary', 'data-machine-control': 'resume', 'data-action': 'job-resume', onClick: () => resume(false, false) }, 'Resume'),
      h('button', { type: 'button', class: 'small danger', 'data-machine-control': 'job-stop', ...(onStopJob === undefined ? { disabled: true } : pressHandlers('job-stop', onStopJob)) }, STOP_TEXT.stopJob),
    ),
    note === null ? null : h('p', { class: 'unavailable', role: 'status' }, note),
  );
}
