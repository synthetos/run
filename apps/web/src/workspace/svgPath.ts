import { count, type Pt } from './outlineGeometry.ts';

/** Parameters before the endpoint. A smooth quadratic (T) has only an endpoint. */
function curvePrefix(command: string): number | null {
  switch (command) {
    case 'C': return 4;
    case 'S':
    case 'Q': return 2;
    case 'T': return 0;
    case 'A': return 5;
    default: return null;
  }
}

interface PathCursor {
  tokens: string[];
  i: number;
  x: number;
  y: number;
}

function endpoint(cursor: PathCursor, cmd: string, skipped: Record<string, number>): Pt | null {
  const command = cmd.toUpperCase();
  const prefix = curvePrefix(command);
  if (prefix !== null) {
    cursor.i += prefix;
    count(skipped, 'curves');
  } else if (command !== 'M' && command !== 'L' && command !== 'H' && command !== 'V') {
    cursor.i++;
    return null;
  }
  const relative = cmd === cmd.toLowerCase();
  if (command !== 'V') cursor.x = (relative ? cursor.x : 0) + Number(cursor.tokens[cursor.i++]);
  if (command !== 'H') cursor.y = (relative ? cursor.y : 0) + Number(cursor.tokens[cursor.i++]);
  return [cursor.x, cursor.y];
}

/** Read line commands and replace curves with chords. Preserve the start point for relative moves after Z. */
export function pathPolys(d: string, skipped: Record<string, number>): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  let start: Pt = [0, 0];
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const cursor: PathCursor = { tokens, i: 0, x: 0, y: 0 };
  let cmd = '';
  while (cursor.i < tokens.length) {
    const t = tokens[cursor.i] as string;
    if (/[a-zA-Z]/.test(t)) {
      cmd = t;
      cursor.i++;
      if (cmd === 'Z' || cmd === 'z') {
        if (cur.length >= 3) out.push(cur);
        cur = [];
        [cursor.x, cursor.y] = start;
      }
      continue;
    }
    const point = endpoint(cursor, cmd, skipped);
    if (point === null) continue;
    if (cmd === 'M' || cmd === 'm') {
      if (cur.length >= 3) out.push(cur);
      start = point;
      cur = [];
      cmd = cmd === 'm' ? 'l' : 'L';
    }
    cur.push(point);
  }
  if (cur.length >= 3) out.push(cur);
  return out.filter((p) => p.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])));
}
