/**
 * Analyze (docs/design/ANALYZE.md): a headline (the time from the firmware model, or at least the cutting at
 * programmed speeds; the facts as numbers), a list (what to fix, the machine, each operation), and one open card.
 * Advanced adds every finding, the machine speeds with their source, the move-rate histogram and the speed comparison.
 *
 * Review only: nothing here changes the file, the machine or the Job checks, and Pause and Stop never wait on it.
 */
import { AddHereDialog } from './tools/AddHere.tsx';
import { h, type ComponentChild } from 'preact';
import { useLayoutEffect } from 'preact/hooks';
import { jobUi } from '../jobUi.ts';
import { advisorStock } from '../advisorState.ts';
import { previewRead, type OpenFile } from '../fileBridge.ts';
import { jobStep, type JobStep } from '../jobWorkflow.ts';
import { returnFromAnalyze } from '../viewHistory.ts';
import { connected } from '../model.ts';
import { missingPlannerSettings } from '../plannerInputs.ts';
import { HeadlineStrip } from './analyze/HeadlineStrip.tsx';
import { Pages } from './analyze/Pages.tsx';

import type { useAnalysis } from './useAnalysis.ts';

/** Opens Job on `step`, or on the step it was left on, and moves the keyboard there. Navigation only. */
function openJob(onView: (view: string) => void, step: JobStep = jobStep.value): void {
  jobStep.value = step;
  onView('job');
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-job-step="${step}"]`)?.focus());
}

function emptyAnalysis(file: OpenFile | null, onView?: (view: string) => void): ComponentChild {
  const read = previewRead.value;
  const message = read === null ? null : read.loading ? 'Reading the file again.' : read.error;
  return h('div', { class: 'analyze-empty', 'data-analyze': 'empty' }, h('p', null, message ?? (file === null ? 'No file open.' : 'No analysis available.')),
    onView ? h('button', { type: 'button', class: 'primary', 'data-action': 'analyze-open-job', onClick: () => openJob(onView, 'file') }, 'Go to File') : null);
}

export function AnalyzeView({ analysis, onView, onReady }: { onReady?: () => void; analysis: ReturnType<typeof useAnalysis>; onView?: (view: string) => void }): ComponentChild {
  useLayoutEffect(() => { onReady?.(); }, []);
  const { live, file, view, estimate, settingsLabel, profile, reading } = analysis;
  const onJob = onView ? () => {
    if (!returnFromAnalyze()) openJob(onView, jobUi(live).active ? 'run' : jobStep.value);
  } : undefined;
  return h(
    'div',
    { class: 'analyze-view' },
    h(AddHereDialog, null),
    h('div', { class: 'view-head' },
      h('div', { class: 'title-block' }, h('h1', null, 'Analyze'), file === null ? null : h('p', { title: file.name }, file.name)),
      onJob ? h('button', { type: 'button', class: 'small', 'data-action': 'analyze-back', onClick: onJob }, 'Back to Job') : null),
    h(
      'div',
      { class: 'scroll-region analyze-scroll', role: 'region', 'aria-label': 'Job analysis', tabindex: view === null ? -1 : 0 },
      view === null
        ? emptyAnalysis(file, onView)
        : h(
            'div',
            { class: 'analyze-page' },
            analysis.refreshing ? h('p', { role: 'status' }, 'Reading the file again.') : h(HeadlineStrip, { view, connected: live !== null && connected(live), estimate, settingsLabel, modelled: profile !== null, reading: reading !== null, material: advisorStock.value?.name ?? null, advanced: analysis.advanced, missing: profile === null ? missingPlannerSettings(reading) : [] }),
            h(Pages, { analysis, view, onJob }),
          ),
    ),
  );
}
