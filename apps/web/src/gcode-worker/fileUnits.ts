/** A suggestion only. No change to the program until the user chooses. */
export interface FileUnits {
  readonly width: number;
  readonly height: number;
  readonly outline?: Float32Array;
  readonly ask: boolean;
  readonly choice?: 'mm' | 'in';
}

const axes = ['X','Y','Z'];
const nonPath = new Set([10,28,28.1,28.2,28.3,30,30.1,53,92,43.1,51,52]);
const motion = new Set([0,1,2,3,38.2,80,81,82,83,84,85,86,87,88,89]);
const word = /([A-Z])\s*([+-]?(?:\d+\.?\d*|\.\d+))/gi;

function median(feeds: number[]) {
  feeds.sort((a,b) => a-b);
  const middle = feeds.length >> 1;
  return !feeds.length ? 0 : feeds.length % 2 ? feeds[middle]! : (feeds[middle-1]! + feeds[middle]!) / 2;
}

interface Measurement {
  relative: boolean;
  mode: number;
  moved: boolean;
  pos: number[];
  lo: number[];
  hi: number[];
  feeds: number[];
  points: number[];
  bounds?: [number,number,number,number];
}

function measure(m: Measurement, values: Record<string, number>) {
  const { lo, hi, pos, relative, mode } = m;
  const [x,y] = pos;
  if ((mode === 2 || mode === 3) && ('I' in values || 'J' in values || 'R' in values)) m.moved = true;
  for (const [axis, key] of axes.entries()) {
    const value = values[key];
    if (value === undefined) continue;
    m.moved = true;
    const target = value + (relative ? pos[axis] ?? 0 : 0);
    const start = relative ? 0 : target;
    lo[axis] = Math.min(lo[axis] ?? start, target);
    hi[axis] = Math.max(hi[axis] ?? start, target);
    pos[axis] = target;
  }
  segment(m,x,y);
}

function segment(m: Measurement, x: number | undefined, y: number | undefined) {
  const {mode, pos} = m;
  // Distinct segments keep rapids out of the fallback drawing. Continue
  // measuring after reaching the point budget, without growing the buffer.
  const [u,v] = pos;
  if (mode < 1 || mode > 3 || x === undefined || y === undefined ||
      u === undefined || v === undefined || (x === u && y === v)) return;
  const box = m.bounds ??= [x,y,x,y];
  box[0] = Math.min(box[0],x,u);
  box[1] = Math.min(box[1],y,v);
  box[2] = Math.max(box[2],x,u);
  box[3] = Math.max(box[3],y,v);
  if (m.points.length < 16384) m.points.push(x,y,u,v);
}

function explicit(line: string, state: Measurement) {
  const values: Record<string, number> = {};
  let skip = false;
  for (const m of line.matchAll(word)) {
    const key = m[1]!.toUpperCase(), n = Number(m[2]);
    if (key !== 'G') { values[key] = n; continue; }
    if (n === 20 || n === 21) return true;
    if (n === 90 || n === 91) state.relative = n === 91;
    if (motion.has(n)) state.mode = n;
    if (nonPath.has(n)) skip = true;
  }
  if (values['F']! > 0) state.feeds.push(values['F']!);
  if (!skip) measure(state, values);
  return false;
}

export function unitsReady(result: { fileUnits?: FileUnits | undefined } | null) {
  return result !== null && (!result.fileUnits || !!result.fileUnits.choice);
}

/** Measure numeric endpoints in the file's own units, never the assumed start or a machine return.
 * A later explicit unit still suppresses the question. Line spans already index the Latin-1 input. */
export function fileUnits(text: string, spans: Uint32Array): FileUnits | undefined {
  const state: Measurement = { pos: [], lo: [], hi: [], feeds: [], points: [], relative: false, mode: 1, moved: false };
  for (let i = 0; i < spans.length; i += 2) {
    const line = text.slice(spans[i], spans[i+1]).replace(/\([^)]*(?:\)|$)|;.*/g, '');
    if (explicit(line, state)) return undefined;
  }
  const { lo, hi, moved, feeds, points } = state;
  const [width,height,depth] = [0,1,2].map(axis => (hi[axis] ?? 0) - (lo[axis] ?? 0)) as [number,number,number];
  const shallow = lo[2]! < 0 && lo[2]! >= -0.25;
  const ask = moved && width <= 96 && height <= 96 && depth <= 5 && median(feeds) <= (shallow ? 350 : 150);
  const [left,bottom,right,top] = state.bounds ?? [lo[0] ?? 0,lo[1] ?? 0,hi[0] ?? 0,hi[1] ?? 0];
  return { width:right-left, height:top-bottom, ask, ...(ask ? { outline: new Float32Array(points.map((n, i) => n - (i % 2 ? bottom : left))) } : { choice: 'mm' as const }) };
}
