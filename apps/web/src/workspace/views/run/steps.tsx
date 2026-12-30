import { stockWarning } from '../placementCut.ts';
import { switchHomed } from '../../switchEvidence.ts';
import { DEMO_ZERO, isDemoFile } from '../../../wizard/demoProgram.ts';
import { currentFile } from '../../fileBridge.ts';
import { reviewedMachine } from '../../machineBeds.ts';
import { h, type ComponentChild } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { type PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { AnalysisWarning } from '../../../preview/ViewerOptions.tsx';
import { sourceProblem } from '../../../projects/jobSource.ts';
import { activeJob, type Job } from '../../jobModel.ts';
import { jobUi, PHASE_TEXT, type JobUi } from '../../jobUi.ts';
import { JOB_STEPS, jobStep } from '../../jobWorkflow.ts';
import { type WorkspaceModel } from '../../model.ts';
import { placeTravelText } from '../../placeTravel.ts';
import { RunPanel } from '../../run/RunPanel.ts';
import type { FileFacts } from '../../samples.ts';
import { JobStatus, type StopHooks } from '../JobViews.ts';
import { JobSetupPanel } from '../SetupView.tsx';
import { JobFileBlock } from './fileBlock.tsx';
import { jobChecks, JobDetails } from './fileDetails.tsx';

export function stepStatus(step: typeof JOB_STEPS[number]['id'], parts: PreviewParts, model: WorkspaceModel | null): string {
  const job = activeJob.value;
  const result = parts.state.status === 'ready' ? parts.state.result : null;
  const ui = jobUi(model?.live.value ?? null);
  switch (step) {
    case 'machine': return job?.machine ? reviewedMachine(job.machine).label : 'Choose machine';
    case 'stock': {
      if (job === null) return 'Define stock';
      const stock = job.setup.stock;
      const size = stock.shape === 'round' ? `Ø${stock.diameter ?? stock.width}` : `${stock.width} × ${stock.depth}`;
      return `${size} × ${stock.thickness} mm`;
    }
    case 'place': return placementStatus({ job });
    case 'check': return checkStatus({ result }, job);
    case 'run': return executionStatus({ ui });
  }
}

function executionStatus({ ui }: { readonly ui: JobUi }): string {
  return ui.active ? PHASE_LABEL(ui.job?.phase ?? 'running') : ui.connected ? 'Review & start' : 'Connect machine';
}

function checkStatus({ result }: { readonly result: PreviewResult | null }, job: Job | null): string {
  return result === null ? 'Review the safety verdict' : result.summary.blocked ? 'Blocked' : result.summary.counts.warn > 0 || stockWarning(job) !== null ? 'Review findings' : sourceProblem(job) ? 'Review the safety verdict' : 'File checked';
}

function placementStatus({ job }: { readonly job: Job | null }): string {
  return job === null ? 'Choose datum' : job.placement.zeroFrom === 'machine' ? 'machine’s work zero' : `${job.placement.datum.corner.replaceAll('-', ' ')} · ${job.placement.datum.height}`;
}

export function JobWorkPanel({ parts, model, stops, onView }: { readonly parts: PreviewParts; readonly model: WorkspaceModel | null; readonly stops: StopHooks; readonly onView: (view: string) => void }): ComponentChild {
  const step = jobStep.value;
  const result = parts.state.status === 'ready' ? parts.state.result : null;
  const facts = result?.facts ?? null;
  const ui = jobUi(model?.live.value ?? null);
  const index = JOB_STEPS.findIndex((s) => s.id === step);
  const panel = useRef<HTMLDivElement>(null);
  const footerNavigation = useRef(false);
  // The Run step supplies its own Back button. Both footers use the same actions.
  const trackNavigation = (event: Event) => {
    footerNavigation.current = event.target instanceof Element &&
      event.target.closest('[data-action="job-step-back"], [data-action="job-step-next"]') !== null;
  };
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
    // Automatic transitions must not steal keyboard focus.
    if (footerNavigation.current) panel.current?.focus({ preventScroll: true });
    footerNavigation.current = false;
  }, [step]);
  return h('aside', { class: 'job-work-panel', id: 'job-work-panel', 'aria-label': 'Job preparation', onClickCapture: trackNavigation },
    // The Run step is a column (owner, 2026-11-09): its list on top, the one tick and Start fixed under it, never scrolled away.
    h('div', { ref: panel, role: 'region', 'aria-label': JOB_STEPS[index]?.label, class: `job-panel-scroll${step === 'run' && !ui.active ? ' run-mode' : ''}`, tabindex: 0 },
      // Step 3 opens the file (spec §7): the block is in the tree on every step, hidden, so the viewer's prompt can click its picker.
      h(JobFileBlock, { parts, model, step }),
      h(JobSetupPanel, { step, locked: ui.active, onView, travel: placeTravelText({ connected: ui.connected, homed: switchHomed(ui.snapshot), travel: ui.job?.report?.travel }) }),
      fileCheckPanel({ step, ui, result, facts, onView }),
      h('section', { hidden: step !== 'run', 'data-job-panel': 'run' }, h('h2', null, ui.active ? 'Run job' : 'Ready to start?'),
        h(RunPanel, { parts, model, onAnalyze: () => onView('analyze') }),
        h(JobStatus, { model, ...stops }))),
    // On the Run step its own footer carries Back beside Start (RunPanel.ts), so nothing pushes Start out of view.
    step === 'run' && !ui.active ? null : stepActions({ index }));
}

function stepActions({ index }: { readonly index: number }): ComponentChild {
  return h('div', { class: 'job-step-actions' },
    index === 0 ? null : h('button', { type: 'button', class: 'small', 'data-action': 'job-step-back', onClick: () => { jobStep.value = JOB_STEPS[index - 1]?.id ?? 'machine'; } }, 'Back'),
    index === JOB_STEPS.length - 1 ? null : h('button', { type: 'button', class: 'small primary', 'data-action': 'job-step-next', onClick: () => { jobStep.value = JOB_STEPS[index + 1]?.id ?? 'run'; } }, `Next: ${JOB_STEPS[index + 1]?.label ?? 'Run'}`));
}

function fileCheckPanel({ step, ui, result, facts, onView }: { readonly step: string; readonly ui: JobUi; readonly result: PreviewResult | null; readonly facts: FileFacts | null; readonly onView: (view: string) => void }): ComponentChild {
  return h('section', { hidden: step !== 'check', 'data-job-panel': 'check' }, h('h2', null, 'Check file'),
    h(AnalysisWarning, { connected: ui.connected, dialect: ui.snapshot?.classification?.dialectId }),
    result === null || facts === null ? h('p', null, 'Open G-code to check it.') : [
      h('ul', { class: 'job-checks', 'data-preview': 'summary', 'aria-label': 'The file check' }, jobChecks(result, facts, stockWarning(activeJob.value))),
      step === 'check' && isDemoFile(currentFile.value?.bytes) ? h('p', { class: 'fine' }, DEMO_ZERO) : null,
      h('details', null, h('summary', null, 'File details'), h(JobDetails, { result, facts })),
    ],
    h('button', { type: 'button', class: 'small', 'data-action': 'advisor-open', onClick: () => onView('analyze') }, 'Analyze feeds & speeds'),
    h('p', { class: 'fine' }, ui.connected ? 'Review the live board check in Run.' : 'Connect for the live board check.'));
}

export const PHASE_LABEL = (phase: string): string => PHASE_TEXT[phase] ?? phase;
