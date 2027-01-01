import type { PreviewResult } from '../../gcode-worker/pipeline.ts';
import { effectiveZero, type Job } from '../jobModel.ts';
import { boardAxes } from '../zeroAdoption.ts';
import { currentFile } from '../fileBridge.ts';
import { liveCutZero } from '../liveZero.ts';
import { runTools } from '../run/reviewedRun.ts';
import { spindleToolChoice } from '../advisorState.ts';
import { cutBounds, placeMargins, pastEdgesText } from '../placeMargins.ts';
import { toolEnvelope } from '../placeTool.ts';

/** All of the plan's zero is the board's. One or two axes still need the point on the stock. */
export function zeroOnBoard(plan: Job): boolean {
  return boardAxes(plan).length === 3;
}

export function placementCut(job: Job) {
  const file = currentFile.value;
  const live = liveCutZero.value;
  const onMachine = zeroOnBoard(job) && job.placement.plannedZero !== null && live !== null;
  const zero = effectiveZero(job, onMachine ? live : null);
  const pathZero = live ?? zero;
  const preview = file?.preview ?? null;
  const raw = preview?.segments == null ? null : cutBounds(preview.segments, job.setup.stock.shape === 'round');
  const box = preview === null ? null : toolEnvelope(preview, runTools.value, spindleToolChoice.value);
  const cut = raw && box ? { ...raw, ...box } : raw;
  const margins = cut === null || severalZeros(preview) ? null : placeMargins(job, cut, box ? 0 : null, pathZero);
  return { file, live, onMachine, zero, pathZero, preview, margins, cut };
}

/** Each part of the file lies at its own zero: one distance for the whole cut would be wrong for the others (RW-3). */
export function severalZeros(preview: Pick<PreviewResult, 'cutSystems'> | null): boolean {
  return (preview?.cutSystems?.systems.length ?? 0) > 1;
}

/** This is a placement warning, independent of the board's travel limits and file analysis. */
export function stockWarning(job: Job | null): string | null {
  if (job === null) return null;
  const { margins } = placementCut(job);
  return margins === null ? null : pastEdgesText(margins);
}
