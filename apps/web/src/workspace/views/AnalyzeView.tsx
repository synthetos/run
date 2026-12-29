/**
 * Analyze (docs/design/ANALYZE.md slice 1): explain the open job before asking anything. A headline (the time from
 * the firmware model, or at least the cutting at programmed speeds; the facts as numbers), "What to fix" (each finding with what it
 * means, what to do, and links to the toolpath and the line in Job), then the operations with the cutting check, one
 * question at a time. Advanced adds every finding, the dense sections, the machine speeds with their source, the
 * move-rate histogram and the speed comparison.
 *
 * Review only: nothing here changes the file, the machine or the Job checks, and Pause and Stop never wait on it.
 */
import { h, type ComponentChild } from 'preact';
import { advisorOperations, advisorRows, advisorStock } from '../advisorState.ts';
import { useLayoutEffect } from 'preact/hooks';
import type { OpenFile } from '../fileBridge.ts';
import { jobStep } from '../jobWorkflow.ts';
import { connected } from '../model.ts';
import { DetailsCard } from './analyze/DetailsCard.tsx';
import { FixList } from './analyze/FixList.tsx';
import { missingPlannerSettings } from '../plannerInputs.ts';
import { HeadlineStrip } from './analyze/HeadlineStrip.tsx';
import { OperationsCard } from './analyze/OperationsCard.tsx';

import type { useAnalysis } from './useAnalysis.ts';

function emptyAnalysis(file: OpenFile | null, onView?: (view: string) => void): ComponentChild {
  const openJob = () => {
    jobStep.value = 'place';
    onView?.('job');
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-job-step="place"]')?.focus());
  };
  return h('div', { class: 'panel', 'data-analyze': 'empty' }, h('p', null, file === null ? 'No file open.' : 'No analysis available.'),
    h('p', { class: 'fine' }, `Stock: ${advisorStock.value?.name ?? 'not chosen'}.`),
    file === null && onView ? h('button', { type: 'button', class: 'small', 'data-action': 'analyze-open-job', onClick: openJob }, 'Go to Open & place job') : null);
}

export function AnalyzeView({ analysis, onView, onReady }: { onReady?: () => void; analysis: ReturnType<typeof useAnalysis>; onView?: (view: string) => void }): ComponentChild {
  useLayoutEffect(() => { onReady?.(); }, []);
  const { live, file, advanced, view, estimate, settingsLabel, profile, reading, blocks, cam } = analysis;
  return h(
    'div',
    { class: 'analyze-view' },
    h('div', { class: 'view-head' }, h('div', { class: 'title-block' }, h('h1', null, 'Analyze'), h('p', null, file?.name ?? 'Open a file in Job.'))),
    h(
      'div',
      { class: 'scroll-region analyze-scroll', role: 'region', 'aria-label': 'Job analysis', tabindex: view === null ? -1 : 0 },
      view === null
        ? emptyAnalysis(file, onView)
        : h(
            'div',
            { class: 'analyze-page' },
            h(HeadlineStrip, { view, connected: live !== null && connected(live), estimate, settingsLabel, modelled: profile !== null, reading: reading !== null, missing: profile === null ? missingPlannerSettings(reading) : [] }),
            h(FixList, { blocks, summary: file?.preview?.summary, report: view.report, cam, estimate, advanced }),
            h(OperationsCard, { blocks, rows: advisorRows.value, stock: advisorStock.value, problem: advisorOperations.value.problem, advanced }),
            advanced ? h(DetailsCard, { view, motion: file?.preview?.motionCoverage }) : null,
          ),
    ),
  );
}
