import { count, finish, MAX_OUTLINE_BYTES, OutlineError, type ParsedOutline, type Pt } from './outlineGeometry.ts';

type Pair = [number, string];
interface Cursor { pairs: Pair[]; i: number }

function fieldsOf(cursor: Cursor): Pair[] {
  const fields: Pair[] = [];
  while (cursor.i < cursor.pairs.length && (cursor.pairs[cursor.i] as Pair)[0] !== 0) {
    fields.push(cursor.pairs[cursor.i++] as Pair);
  }
  return fields;
}

function coordinate(fields: Pair[], code: number): number {
  return Number.parseFloat(fields.find((f) => f[0] === code)?.[1] ?? 'NaN');
}

function polyline(cursor: Cursor): Pt[] {
  const pts: Pt[] = [];
  while (cursor.i < cursor.pairs.length && (cursor.pairs[cursor.i] as Pair)[1] === 'VERTEX') {
    cursor.i++;
    const fields = fieldsOf(cursor);
    const x = coordinate(fields, 10);
    const y = coordinate(fields, 20);
    if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
  }
  return pts;
}

function lightweightPolyline(fields: Pair[]): Pt[] {
  const xs = fields.filter((f) => f[0] === 10).map((f) => Number.parseFloat(f[1]));
  const ys = fields.filter((f) => f[0] === 20).map((f) => Number.parseFloat(f[1]));
  return xs.map((x, k) => [x, ys[k] ?? Number.NaN] as Pt).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
}

interface Drawing {
  polys: Pt[][];
  circles: [number, number, number][];
  segments: [Pt, Pt][];
  skipped: Record<string, number>;
}

function readEntity(type: string, cursor: Cursor, drawing: Drawing): void {
  const fields = fieldsOf(cursor);
  const get = (code: number) => coordinate(fields, code);
  if (type === 'LWPOLYLINE' || type === 'POLYLINE') {
    const pts = type === 'LWPOLYLINE' ? lightweightPolyline(fields) : polyline(cursor);
    if (pts.length >= 3) drawing.polys.push(pts);
  } else if (type === 'CIRCLE') {
    const c: [number, number, number] = [get(10), get(20), get(40)];
    if (c.every(Number.isFinite) && c[2] > 0) drawing.circles.push(c);
  } else if (type === 'LINE') {
    const a: Pt = [get(10), get(20)];
    const b: Pt = [get(11), get(21)];
    if ([...a, ...b].every(Number.isFinite)) drawing.segments.push([a, b]);
  } else if (type !== 'VERTEX' && type !== 'SEQEND') count(drawing.skipped, type);
}

/** Consume incident edges in file order, including at forks and rounded ties. */
function chainLines({ polys, segments }: Drawing): void {
  const key = (p: Pt): string => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
  const keys = segments.map(([a, b]) => [key(a), key(b)] as const);
  const incident = new Map<string, number[]>();
  // Descending insertion makes pop return the earliest unused matching segment.
  for (let i = keys.length - 1; i >= 0; i--) {
    for (const endpoint of keys[i]!) {
      const edges = incident.get(endpoint);
      if (edges) edges.push(i);
      else incident.set(endpoint, [i]);
    }
  }
  const used = new Uint8Array(segments.length);
  for (const [i, [a, b]] of segments.entries()) {
    if (used[i]) continue;
    used[i] = 1;
    const loop = [a, b];
    const [start, second] = keys[i]!;
    let end = second;
    while (end !== start) {
      const next = incident.get(end)?.pop();
      if (next === undefined) break;
      if (used[next]) continue;
      used[next] = 1;
      const other = keys[next]![0] === end ? 1 : 0;
      loop.push(segments[next]![other]);
      end = keys[next]![other];
    }
    if (loop.length >= 4 && end === start) polys.push(loop.slice(0, -1));
  }
}

export function parseDxfOutline(text: string): ParsedOutline {
  if (text.length > MAX_OUTLINE_BYTES) throw new OutlineError('The file is too large to read here.');
  const lines = text.split(/\r?\n/);
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number.parseInt((lines[i] as string).trim(), 10), (lines[i + 1] as string).trim()]);
  const cursor: Cursor = { pairs, i: 0 };
  const drawing: Drawing = { polys: [], circles: [], segments: [], skipped: {} };
  let inEntities = false;
  while (cursor.i < pairs.length) {
    const [code, value] = pairs[cursor.i++] as Pair;
    if (code === 2 && value === 'ENTITIES') inEntities = true;
    if (code === 0 && value === 'ENDSEC') inEntities = false;
    if (inEntities && code === 0) readEntity(value, cursor, drawing);
  }
  chainLines(drawing);
  return finish(drawing.polys, drawing.circles, false, drawing.skipped);
}
