import { blockingFindings, blockedFileNote } from '../blockingFindings.ts';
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
import { useEffect } from 'preact/hooks';
import { advisorOperations, advisorRows, advisorStock } from '../advisorState.ts';
import { boardReading, lastReadLabel, type InputSources } from '../analysisInputs.ts';
import { estimateFor, inputSources, motionView, programReport, rememberReading, requestEstimate } from '../analysisState.ts';
import { plannerProfile } from '../plannerInputs.ts';
import { currentFile, type OpenFile } from '../fileBridge.ts';
import { jobStep, uiLevel } from '../jobWorkflow.ts';
import { connected, type WorkspaceModel } from '../model.ts';
import { usePublishNotes } from '../notes/usePublishNotes.ts';
import { analysisNotes } from './analyze/analysisNotes.ts';
import { DetailsCard } from './analyze/DetailsCard.ts';
import { fixesFor } from './analyze/findings.ts';
import { FixList } from './analyze/FixList.ts';
import { HeadlineStrip } from './analyze/HeadlineStrip.ts';
import { OperationsCard } from './analyze/OperationsCard.ts';

function useAnalysisInputs(model: WorkspaceModel | null) {
  const live = model?.live.value ?? null;
  // A connected board's settings are kept as "Last read …" for when it is not connected.
  useEffect(() => rememberReading(boardReading(live, Date.now())), [live?.readout.settings, live?.message?.snapshot?.live.unit]);
  const file = currentFile.value;
  const report = programReport.value;
  const advanced = uiLevel.value.value === 'advanced';
  const sources = inputSources(live, Date.now());
  const view = report === null ? null : motionView(report, sources);
  return { live, file, report, advanced, sources, view };
}

function useAnalysisEstimate(file: OpenFile | null, sources: InputSources) {
  // The firmware time model, when the machine's planner settings are known (connected, or a saved reading).
  const reading = sources.live ?? sources.saved;
  const profile = plannerProfile(reading);
  useEffect(() => requestEstimate(file, profile), [file?.preview, JSON.stringify(profile)]);
  const estimate = estimateFor(file?.preview, profile);
  const settingsLabel = sources.live !== null ? 'Board settings' : sources.saved !== null ? lastReadLabel(sources.saved.at) : null;
  return { estimate, settingsLabel, profile, reading };
}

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

export function AnalyzeView({ model = null, onView }: { readonly model?: WorkspaceModel | null; readonly onView?: (view: string) => void }): ComponentChild {
  const { live, file, report, advanced, sources, view } = useAnalysisInputs(model);
  const { estimate, settingsLabel, profile, reading } = useAnalysisEstimate(file, sources);
  // The findings also go to the Notes tab, so the Run step can point at them without inline text.
  const blocks = blockingFindings(file?.preview);
  const cam = file?.preview?.cam ?? null;
  usePublishNotes('analyze', [...blockedFileNote(blocks), ...(report === null ? [] : analysisNotes(fixesFor(report, cam, estimate)))]);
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
            h(HeadlineStrip, { view, connected: live !== null && connected(live), estimate, settingsLabel, modelled: profile !== null, reading: reading !== null }),
            h(FixList, { blocks, report: view.report, cam, estimate, advanced }),
            h(OperationsCard, { blocks, rows: advisorRows.value, stock: advisorStock.value, problem: advisorOperations.value.problem, advanced }),
            advanced ? h(DetailsCard, { view }) : null,
          ),
    ),
  );
}
