import { CheckCard } from '../check/CheckCard.tsx';
import { switchHomed } from '../../switchEvidence.ts';
import { h, type ComponentChild } from 'preact';
import { PanelShell } from './PanelShell.tsx';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { type PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { AnalysisWarning } from '../../../preview/ViewerOptions.tsx';
import { jobUi, PHASE_TEXT, type JobUi } from '../../jobUi.ts';
import { jobStep } from '../../jobWorkflow.ts';
import { type WorkspaceModel } from '../../model.ts';
import { placeTravelText } from '../../placeTravel.ts';
import { RunPanel } from '../../run/RunPanel.ts';
import type { FileFacts } from '../../samples.ts';
import { JobStatus, type StopHooks } from '../JobViews.ts';
import { JobSetupPanel } from '../SetupView.tsx';
import { JobFileBlock } from './fileBlock.tsx';

export function JobWorkPanel({ parts, model, stops, onView }: { readonly parts: PreviewParts; readonly model: WorkspaceModel | null; readonly stops: StopHooks; readonly onView: (view: string) => void }): ComponentChild {
  const step = jobStep.value;
  const result = parts.state.status === 'ready' ? parts.state.result : null;
  const facts = result?.facts ?? null;
  const ui = jobUi(model?.live.value ?? null);
  return h(PanelShell, { active: ui.active, fileOpen: result !== null },
      h(JobFileBlock, { parts, model, step }),
      h(JobSetupPanel, { step, locked: ui.active, travel: setupTravel(ui) }),
      fileCheckPanel({ step, ui, result, facts, onView }),
      h('section', { hidden: step !== 'run', 'data-job-panel': 'run' },
        h(RunPanel, { parts, model, onAnalyze: () => onView('analyze') }),
        h(JobStatus, { model, ...stops }),
        ui.job?.phase === 'done' && result && result.hash === ui.job.hash
          ? h('button', { type: 'button', class: 'small', onClick: () => {
            jobStep.value = 'file';
            document.querySelector<HTMLInputElement>('[data-region="job"] input[data-preview="file"]')?.click();
          } }, 'Open another file')
          : null));
}

function fileCheckPanel({ step, ui, result, facts, onView }: { readonly step: string; readonly ui: JobUi; readonly result: PreviewResult | null; readonly facts: FileFacts | null; readonly onView: (view: string) => void }): ComponentChild {
  return h('section', { hidden: step !== 'check', 'data-job-panel': 'check' },
    h(AnalysisWarning, { connected: ui.connected, dialect: ui.snapshot?.classification?.dialectId }),
    result === null || facts === null ? h('p', null, 'Open G-code to check it.')
      : h(CheckCard, { key: result.hash, result, onView, travel: setupTravel(ui) }));
}

export const PHASE_LABEL = (phase: string): string => PHASE_TEXT[phase] ?? phase;

function setupTravel(ui: JobUi): string | null {
  const travel = ui.job?.report?.travel;
  if (!ui.connected || !switchHomed(ui.snapshot) || !travel) return null;
  return placeTravelText({ connected: true, homed: true, travel });
}
