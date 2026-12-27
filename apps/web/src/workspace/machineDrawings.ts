/**
 * Blueprint-style machine illustrations for the Machines view, ported from
 * the workspace design study (docs/design/workspace-prototype/machines.mjs).
 * Each drawing is built from simple solids and drawn as hidden-line SVG from
 * the general, public arrangement of the machine family; none is a
 * dimensioned drawing of a product, and no maker's artwork is used.
 *
 * Pure: `machineDrawing(id)` returns a view box and paths that a component
 * renders as SVG elements (never as markup).
 */
import { Drawing, type MachineDrawing } from './drawings/drawingPrimitives.ts';
import { BUILDERS } from './drawings/machineTemplates.ts';

export { camera } from './drawings/projection.ts';
export type { DrawingPath, MachineDrawing } from './drawings/drawingPrimitives.ts';
export { CATALOGUE, type MachineTemplate } from './drawings/machineTemplates.ts';

const cache = new Map<string, MachineDrawing>();

export function machineDrawing(id: string): MachineDrawing {
  const hit = cache.get(id);
  if (hit !== undefined) return hit;
  const d = new Drawing();
  (BUILDERS[id] ?? BUILDERS['custom'] as (d: Drawing) => void)(d);
  const out = d.render();
  cache.set(id, out);
  return out;
}
