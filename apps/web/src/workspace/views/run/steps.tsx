/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';
import { currentBlock } from '../../ControlBlockCard.tsx';
import { blockedFile } from '../check/BlockedFile.tsx';
import { CheckCard } from '../check/CheckCard.tsx';
import { systemToSelect } from '../../cutZero.ts';
import { switchHomed } from '../../switchEvidence.ts';
import { h, type ComponentChild } from 'preact';
import { jobControls, receiptJob } from '../JobStatusCard.ts';
import { PanelShell, panelFooter } from './PanelShell.tsx';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { type PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { AnalysisWarning } from '../../../preview/ViewerOptions.tsx';
import { jobUi, PHASE_TEXT, type JobUi } from '../../jobUi.ts';
import { jobStep, uiLevel } from '../../jobWorkflow.ts';
import { type WorkspaceModel } from '../../model.ts';
import { placeTravelText } from '../../placeTravel.ts';
import { RunPanel } from '../../run/RunPanel.ts';
import { fileSpeedRanges } from '../../run/boardSpeed.ts';
import { zeroTooHighFor } from '../../run/zeroTooHigh.ts';
import { zeroAgain } from '../../zeroAgain.ts';
import { zeroAsk } from '../../zeroCard.ts';
import { zeroComesNext } from '../../zeroSystem.ts';
import type { SpindleRanges } from '../../spindleReadout.ts';
import type { FileFacts } from '../../samples.ts';
import { JobStatus, JobStopCard, type StopHooks } from '../JobViews.ts';
import { OverrideControls } from '../OverrideControls.tsx';
import { ToolResumeButton } from './toolResume.ts';
import { JobSetupPanel } from '../SetupView.tsx';
import { JobFileBlock } from './fileBlock.tsx';

export function JobWorkPanel({ parts, model, stops, onView, onZeroZ }: { onZeroZ?: () => void; readonly parts: PreviewParts; readonly model: WorkspaceModel | null; readonly stops: StopHooks; readonly onView: (view: string) => void }): ComponentChild {
  const step = jobStep.value;
  const result = parts.state.status === 'ready' ? parts.state.result : null;
  const facts = result?.facts ?? null;
  const view = model?.live.value ?? null;
  const ui = jobUi(view);
  const tool = ui.job?.phase === 'toolChange' && ui.job.toolChange !== null;
  const block = currentBlock(model);
  const zero = zeroZ(block, onZeroZ);
  const tooHigh = zeroTooHighFor(ui.job, result);
  const receipt = useReceipt(ui, result);
  const again = zeroAgain(ui, result);
  const current = currentFacts(result, ui);
  const ask = zeroAsk(ui.snapshot, block);
  const runFooter = runningFooter(ui, stops, step === 'run' ? model : null) ?? receipt.actions;
  return h(PanelShell, { above: step === 'run' ? h(OverrideControls, { model, starved: parts.starved }) : null, checkAction: checkAction(step, result, ui.active), runFooter, active: ui.active, tool, fileOpen: result !== null, zeroOpen: tooHigh || ask.press === 'check' || zeroComesNext(ui.snapshot, again) },
      h(JobFileBlock, { parts, model, step }),
      h(JobSetupPanel, { step, locked: ui.active, travel: setupTravel(ui, result), tooHigh, again, ask }),
      fileCheckPanel({ tools: parts.tools, step, ui, result, facts, onView, ranges: fileSpeedRanges(view) }),
      h('section', { hidden: step !== 'run', 'data-job-panel': 'run' },
        h(RunPanel, { parts, model, receipt: receipt.show, onView }),
        step === 'run' ? h(JobStopCard, { model, ...stops, onZeroZ: zero, facts: current }) : null,
        !receipt.reviewing ? h(JobStatus, { model, ...stops, facts: current, compact: tool, footer:true }) : null));
}

/** Re-zero Z… on the tool change card: in Advanced, while nothing blocks the machine. */
function zeroZ(block: ReturnType<typeof currentBlock>, onZeroZ: (() => void) | undefined): (() => void) | undefined {
  return uiLevel.value.value === 'advanced' && !block ? onZeroZ : undefined;
}

/**
 * The fixed footer while a started job is active: Pause and Stop job. At a tool change on the Run step, where the stop
 * card asks C34, Resume… takes Start's old place to their right; they do not move (first walk, finding 9). `onRunStep`
 * is the model when the Run step is shown, else null.
 */
function runningFooter(ui: JobUi, stops: StopHooks, onRunStep: WorkspaceModel | null): ComponentChild | null {
  if (!ui.active || ui.job?.startedAt == null) return null;
  return h(RunningFooter, { job: ui.job, stops, model: onRunStep });
}

function RunningFooter({ job, stops, model }: {
  job: NonNullable<JobUi['job']>; stops: StopHooks; model: WorkspaceModel | null;
}) {
  const [note, setNote] = useState<string | null>(null);
  const send = model?.actions.value?.job;
  const paused = job.phase === 'programStop' || job.phase === 'breakpoint';
  useEffect(() => setNote(null), [job.phase, model]);
  const tool = job.phase === 'toolChange' && job.toolChange !== null;
  return <>
    {paused && send && <p role="status" class="unavailable resume-reason">{note}</p>}
    <div class="job-step-actions">
      {jobControls(stops.onPause, stops.onStopJob)}
      {tool && send && <ToolResumeButton />}
      {paused && send && <button type="button" class="small primary" data-machine-control="resume" data-action="job-resume"
        onClick={() => void send({ op:'resume', skip:false, spindleRestart:false }).then(setNote)}>Resume</button>}
    </div>
  </>;
}

function useReceipt(ui: JobUi, result: PreviewResult | null) {
  const [reviewed, review] = useState<string | null>(null);
  const job = receiptJob(ui.job);
  if (!job || job.startedAt === null || job.endedAt === null || job.hash !== result?.hash ||
      !['done','stopped','failed'].includes(job.phase)) return { reviewing:false, show:false, actions:null };
  const id = [ui.snapshot?.epoch,job.hash,job.startedAt,job.endedAt].join('/');
  if (reviewed === id) return { reviewing:true, show:false, actions:null };
  return { reviewing:false, show:true, actions: ui.snapshot?.overlays.includes('LOST') ? null : receiptButtons(job.phase === 'done', () => review(id)) };
}

/** The main button, at the right: after a whole run the next file, after a stop the same file again. */
function receiptButtons(done: boolean, onAgain: () => void): ComponentChild {
  const again = h('button', { type: 'button', class: done ? 'small' : 'primary', 'data-action':'run-again', onClick: onAgain }, 'Run again');
  const other = openAnother(done);
  return done ? panelFooter('run', other, again) : panelFooter('run', again, other);
}


function checkAction(step: string, result: PreviewResult | null, active: boolean) {
  return step === 'check' && blockedFile(result) && !active ? openAnother(true) : null;
}

function openAnother(primary: boolean) {
  return h('button', { type: 'button', class: primary ? 'primary' : 'small', 'data-action':'open-another', onClick: () => {
    if (jobStep.value !== 'check') jobStep.value = 'file';
    document.querySelector<HTMLInputElement>('[data-region="job"] input[data-preview="file"]')?.click();
  } }, 'Open another file');
}

function fileCheckPanel({ tools, step, ui, result, facts, onView, ranges }: { readonly ranges: SpindleRanges | null; tools: PreviewParts['tools']; readonly step: string; readonly ui: JobUi; readonly result: PreviewResult | null; readonly facts: FileFacts | null; readonly onView: (view: string) => void }): ComponentChild {
  return h('section', { hidden: step !== 'check', 'data-job-panel': 'check' },
    h(AnalysisWarning, {
      connected: ui.connected, readOnly: ui.snapshot?.classification?.mode === 'readOnly',
      reason: ui.snapshot?.classification?.reason, dialect: ui.snapshot?.classification?.dialectId,
    }),
    result === null || facts === null ? h('p', null, 'Open G-code to check it.')
      : h(CheckCard, { snapshot: ui.connected ? ui.snapshot : null, key: result.hash, ranges, tools, result, job: ui.job, onView, travel: setupTravel(ui, result) }));
}

export const PHASE_LABEL = (phase: string): string => PHASE_TEXT[phase] ?? phase;

function setupTravel(ui: JobUi, result: PreviewResult | null): string | null {
  const travel = ui.job?.report?.travel;
  // A block is about an axis that is homed, whatever the others are.
  // With a zero to set again, the check was made at the old one.
  if (!ui.connected || ui.snapshot?.positionCount.start || !travel || (travel.block === null && !switchHomed(ui.snapshot))) return null;
  return placeTravelText({ connected: true, homed: true, travel, other: systemToSelect(ui.snapshot, result?.cutSystems) });
}

function currentFacts(result: PreviewResult | null, ui: JobUi) {
  return result && result.hash === ui.job?.hash ? result.facts ?? undefined : undefined;
}
