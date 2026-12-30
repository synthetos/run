/** Keep board readings, estimates and Job notes current before the first Analyze visit. */
import { blockingFindings, blockedFileNote } from '../blockingFindings.ts';
import { useEffect } from 'preact/hooks';
import { boardReading, lastReadLabel, type InputSources } from '../analysisInputs.ts';
import { analysisFile } from '../analysisFile.ts';
import { estimateFor, inputSources, motionView, programReport, rememberReading, requestEstimate } from '../analysisState.ts';
import { plannerProfile } from '../plannerInputs.ts';
import { currentFile, type OpenFile } from '../fileBridge.ts';
import { uiLevel } from '../jobWorkflow.ts';
import { type WorkspaceModel } from '../model.ts';
import { usePublishNotes } from '../notes/usePublishNotes.ts';
import { analysisNotes } from './analyze/analysisNotes.ts';
import { fixesFor } from './analyze/findings.ts';

function useAnalysisInputs(model: WorkspaceModel | null) {
  const live = model?.live.value ?? null;
  // A connected board's settings are kept as "Last read …" for when it is not connected.
  useEffect(() => rememberReading(boardReading(live, Date.now())), [live?.readout.settings, live?.readout.settingsUnit]);
  const held = analysisFile.value;
  const file = held?.file ?? null;
  const report = programReport.value;
  const advanced = uiLevel.value.value === 'advanced';
  const sources = inputSources(live, Date.now());
  const view = report === null ? null : motionView(report, sources);
  return { live, file, fileKey: held?.key ?? null, report, advanced, sources, view };
}

function useAnalysisEstimate(file: OpenFile | null, sources: InputSources) {
  // The firmware time model, when the machine's planner settings are known (connected, or a saved reading).
  const reading = sources.live ?? sources.saved;
  const profile = plannerProfile(reading);
  // Asked of the reading the worker holds now, never of one it is replacing.
  const ready = currentFile.value;
  useEffect(() => requestEstimate(ready, profile), [ready?.preview, JSON.stringify(profile)]);
  const estimate = estimateFor(file?.preview, profile);
  const settingsLabel = sources.live !== null ? 'Board settings' : sources.saved !== null ? lastReadLabel(sources.saved.at) : null;
  return { estimate, settingsLabel, profile, reading };
}

export function useAnalysis(model: WorkspaceModel | null) {
  const { live, file, fileKey, report, advanced, sources, view } = useAnalysisInputs(model);
  const { estimate, settingsLabel, profile, reading } = useAnalysisEstimate(file, sources);
  // The findings also go to the Notes tab, so the Run step can point at them without inline text.
  const blocks = blockingFindings(file?.preview);
  const cam = file?.preview?.cam ?? null;
  const refreshing = file !== null && currentFile.value === null;
  usePublishNotes('analyze', refreshing ? [] : [...blockedFileNote(blocks), ...(report === null ? [] : analysisNotes(fixesFor(report, cam, estimate)))]);
  return { live, file, fileKey, refreshing, advanced, view, estimate, settingsLabel, profile, reading, blocks, cam };
}
