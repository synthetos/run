/**
 * Fixture outlines from DXF and SVG files, parsed locally (WORKSPACE_FEATURES
 * "Workholding and bed"): the largest closed outline becomes the solid and
 * circles become holes. Units are taken as millimetres.
 *
 * The SVG is read as text with a small tag scanner, never parsed into a
 * document (DOMParser is an HTML sink under Trusted Types, and the file is
 * untrusted): only `rect`, `circle`, `ellipse`, `polygon`, `polyline` and
 * simple `path` data (M, L, H, V, Z, absolute and relative) are read; every
 * other construct is ignored. The DXF reader takes LWPOLYLINE, POLYLINE with
 * VERTEX, LINE chains and CIRCLE entities from the ENTITIES section.
 *
 * What a file holds that the reader does not understand is counted in
 * `skipped` (by entity or element name, curves flattened to chords under
 * "curves"), so an import can say what it left out before it is accepted.
 *
 * Pure and bounded: files over `MAX_OUTLINE_BYTES` are refused. The cap
 * matches what a project stores for a drawing (projects/limits.ts `other`).
 */
import { parseDxfOutline } from './dxfOutline.ts';
import { parseSvgOutline } from './svgOutline.ts';
import type { ParsedOutline } from './outlineGeometry.ts';

export { MAX_OUTLINE_BYTES, OutlineError, type ParsedOutline, type Pt } from './outlineGeometry.ts';
export { parseDxfOutline, parseSvgOutline };

export function parseOutline(name: string, text: string): ParsedOutline {
  return /\.dxf$/i.test(name) ? parseDxfOutline(text) : parseSvgOutline(text);
}
