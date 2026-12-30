import { effectiveZero, type Job } from '../jobModel.ts';
import { currentFile } from '../fileBridge.ts';
import { liveWorkZero } from '../liveZero.ts';
import { runTools } from '../run/reviewedRun.ts';
import { spindleToolChoice } from '../advisorState.ts';
import { cutBounds, placeMargins, pastEdgesText } from '../placeMargins.ts';
import { toolEnvelope } from '../placeTool.ts';

export function placementCut(job: Job) {
  const file = currentFile.value;
  const live = job.placement.plannedZero ? liveWorkZero.value : null;
  const onMachine = job.placement.zeroFrom === 'machine' && live !== null;
  const zero = effectiveZero(job, live);
  const preview = file?.preview ?? null;
  const raw = preview?.segments == null ? null : cutBounds(preview.segments, job.setup.stock.shape === 'round');
  const box = preview === null ? null : toolEnvelope(preview, runTools.value, spindleToolChoice.value);
  const cut = raw && box ? { ...raw, ...box } : raw;
  const margins = cut === null ? null : placeMargins(job, cut, box ? 0 : null, zero);
  return { file, live, onMachine, zero, preview, margins, cut };
}

/** This is a placement warning, independent of the board's travel limits and file analysis. */
export function stockWarning(job: Job | null): string | null {
  if (job === null) return null;
  const { margins } = placementCut(job);
  return margins === null ? null : pastEdgesText(margins);
}
