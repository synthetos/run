import { count, finish, MAX_OUTLINE_BYTES, OutlineError, type ParsedOutline, type Pt } from './outlineGeometry.ts';
import { pathPolys } from './svgPath.ts';

const NUM = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m === null ? null : (m[2] ?? m[3] ?? null);
}

function n(tag: string, name: string): number {
  const v = Number.parseFloat(attr(tag, name) ?? '0');
  return Number.isFinite(v) ? v : 0;
}

function numbers(text: string): number[] {
  return (text.match(NUM) ?? []).map(Number);
}

function addRectangle(tag: string, polys: Pt[][]): void {
  const x = n(tag, 'x');
  const y = n(tag, 'y');
  const w = n(tag, 'width');
  const hh = n(tag, 'height');
  if (w > 0 && hh > 0) polys.push([[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]]);
}

function addPoints(tag: string, polys: Pt[][]): void {
  const v = numbers(attr(tag, 'points') ?? '');
  const pts: Pt[] = [];
  for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i] as number, v[i + 1] as number]);
  if (pts.length >= 3) polys.push(pts);
}

/** SVG elements that draw something the reader does not take. */
const SVG_UNREAD = /<\s*(line|text|image|use|g)\b/gi;

export function parseSvgOutline(text: string): ParsedOutline {
  if (text.length > MAX_OUTLINE_BYTES) throw new OutlineError('The file is too large to read here.');
  const polys: Pt[][] = [];
  const circles: [number, number, number][] = [];
  const skipped: Record<string, number> = {};
  for (const m of text.matchAll(SVG_UNREAD)) if ((m[1] as string).toLowerCase() !== 'g') count(skipped, (m[1] as string).toLowerCase());
  for (const m of text.matchAll(/<\s*(rect|circle|ellipse|polygon|polyline|path)\b([^>]*)>/gi)) {
    const kind = (m[1] as string).toLowerCase();
    const tag = m[2] as string;
    if (kind === 'rect') {
      addRectangle(tag, polys);
    } else if (kind === 'circle') {
      const r = n(tag, 'r');
      if (r > 0) circles.push([n(tag, 'cx'), n(tag, 'cy'), r]);
    } else if (kind === 'ellipse') {
      const r = (n(tag, 'rx') + n(tag, 'ry')) / 2;
      if (r > 0) circles.push([n(tag, 'cx'), n(tag, 'cy'), r]);
    } else if (kind === 'polygon' || kind === 'polyline') {
      addPoints(tag, polys);
    } else {
      polys.push(...pathPolys(attr(tag, 'd') ?? '', skipped));
    }
  }
  return finish(polys, circles, true, skipped);
}
