/** @jsxImportSource preact */
import type { PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { jobStep } from '../../jobWorkflow.ts';
import type { WorkspaceModel } from '../../model.ts';
import { stepValues, type StepState } from './stepValues.ts';

const labels: Record<StepState, string> = {
  todo: 'to do', current: 'current', done: 'done', needs: 'needs a look', blocked: 'blocked',
};

function StepMark({ state, number }: { state: StepState; number: number }) {
  const path = state === 'done' ? 'M3 8l3 3 7-7' : state === 'needs' ? 'M8 3v6M8 12v.2' : 'M3 3l10 10M13 3L3 13';
  return <span class="step-number" aria-hidden="true">
    {state === 'todo' || state === 'current' ? number :
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d={path} />
      </svg>}
  </span>;
}

export function StepBar({ parts, model }: { parts: PreviewParts; model: WorkspaceModel | null }) {
  const current = jobStep.value;
  const { steps, progress, changingTool } = stepValues(parts, model, current);
  return <nav class="job-step-bar" aria-label="Job steps">
    {steps.map(({ id, label, value, state }, index) =>
      <button key={id} type="button" data-action={`job-step-${id}`} data-job-step={id} data-state={state}
        aria-controls="job-work-panel" aria-current={current === id ? 'step' : undefined}
        onClick={() => { jobStep.value = id; }}>
        <StepMark state={state} number={index + 1} />
        <span class="step-copy"><strong title={label}>{label}</strong><small hidden={state === 'todo' && !(id === 'run' && changingTool)} title={value}>{value}</small></span>
        <span class="sr-only">, {labels[state]}</span>
      </button>)}
    <span aria-hidden="true" class="job-step-progress" data-progress={progress} />
  </nav>;
}
