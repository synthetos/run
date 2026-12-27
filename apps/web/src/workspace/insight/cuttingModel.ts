/**
 * The Advanced "Cutting" rows (owner, 2026-11-09): the active tool, the spindle speed, the feed, the chip load and the
 * surface speed, compared with the job's stock material. Pure: the view passes in the live readings, the tool table
 * and the material. When something is missing the rows say what, in one line, with what fixes it.
 */
import { chipLoad, rubbingRisk, surfaceSpeedMpm, usesFullDiameterNote, verdict, type Range, type Reference, type Verdict } from './chipLoad.ts';
import { activeTool, cuttingReference, feedInput, spindleInput, type CuttingInput, type Missing } from './cuttingInputs.ts';

export { MM_PER_IN, type CuttingInput, type Fix, type Missing } from './cuttingInputs.ts';

export interface CuttingRows {
  readonly tool: { readonly number: number; readonly name: string; readonly diameter: number; readonly flutes: number; readonly from: 'board' | 'file' } | null;
  readonly spindle: { readonly rpm: number; readonly from: 'board' | 'file' } | null;
  readonly feed: { readonly mmMin: number; readonly from: 'moving' | 'programmed' } | null;
  readonly chipLoad: { readonly value: number; readonly verdict: Verdict | null; readonly rubbing: boolean; readonly range: Range | null } | null;
  readonly surface: { readonly value: number; readonly reference: string | null } | null;
  readonly reference: Reference | null;
  readonly note: string | null;
  readonly missing: readonly Missing[];
}

function surfaceReference(reference: Reference | null): string | null {
  if (reference === null) return null;
  if (reference.from === 'tool') {
    const vc = reference.target.vc;
    return vc !== undefined && vc > 0 ? `tool data ${Math.round(vc)} m/min` : null;
  }
  return reference.vc === null ? null : `range ${Math.round(reference.vc.min)}–${Math.round(reference.vc.max)} m/min`;
}

function chipRow(fz: number | null, reference: Reference | null): CuttingRows['chipLoad'] {
  if (fz === null) return null;
  return {
    value: fz,
    verdict: reference === null ? null : verdict(fz, reference.fz),
    rubbing: reference !== null && rubbingRisk(fz, reference),
    range: reference?.fz ?? null,
  };
}

export function cuttingRows(i: CuttingInput): CuttingRows {
  const missing: Missing[] = [];
  const feed = feedInput(i);
  const spindle = spindleInput(i);
  if (spindle === null) missing.push({ text: 'Spindle speed not known: the board does not report it.', fix: null });
  const { record: t, tool } = activeTool(i, missing);
  const reference = cuttingReference(i, t, missing);

  const fz = t === null ? null : chipLoad(feed?.mmMin ?? null, spindle?.rpm ?? null, t.geometry.flutes);
  const vc = t === null ? null : surfaceSpeedMpm(t.geometry.diameter, spindle?.rpm ?? null);
  const vcReference = surfaceReference(reference);
  return {
    tool,
    spindle,
    feed,
    chipLoad: chipRow(fz, reference),
    surface: vc === null ? null : { value: vc, reference: vcReference },
    reference,
    note: t === null ? null : usesFullDiameterNote(t.type),
    missing,
  };
}
