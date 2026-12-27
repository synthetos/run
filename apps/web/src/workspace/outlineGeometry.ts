export type Pt = readonly [number, number];

export interface ParsedOutline {
  readonly outline: readonly Pt[];
  readonly holes: readonly (readonly [number, number, number])[];
  readonly width: number;
  readonly depth: number;
  /** Entities or elements the reader ignored, by name, with how many; curves it flattened under `curves`. */
  readonly skipped: Readonly<Record<string, number>>;
}

export const MAX_OUTLINE_BYTES = 20 * 1024 * 1024;

export class OutlineError extends Error {
  override readonly name = 'OutlineError';
}

function area(poly: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i] as Pt;
    const q = poly[(i + 1) % poly.length] as Pt;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

/** Moves the result so its outline starts at 0,0 (bottom-left), with Y up. */
export function finish(polys: readonly (readonly Pt[])[], circles: readonly (readonly [number, number, number])[], flipY: boolean, skipped: Readonly<Record<string, number>>): ParsedOutline {
  const closed = polys.filter((p) => p.length >= 3);
  let best: readonly Pt[] | null = null;
  for (const p of closed) if (best === null || area(p) > area(best)) best = p;
  let outline: readonly Pt[];
  let holes = circles;
  if (best === null) {
    // No polygon: a single large circle is the outline (a round plate).
    const big = [...circles].sort((a, b) => b[2] - a[2])[0];
    if (big === undefined) throw new OutlineError('No closed outline or circle was found in the file.');
    outline = Array.from({ length: 48 }, (_, k) => [big[0] + big[2] * Math.cos((k / 48) * Math.PI * 2), big[1] + big[2] * Math.sin((k / 48) * Math.PI * 2)] as Pt);
    holes = circles.filter((c) => c !== big);
  } else outline = best;
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  if (!Number.isFinite(minX) || maxX - minX <= 0 || maxY - minY <= 0) throw new OutlineError('The outline has no area.');
  const tx = (p: Pt): Pt => [p[0] - minX, flipY ? maxY - p[1] : p[1] - minY];
  return {
    outline: outline.map(tx),
    holes: holes.filter((c) => c[0] > minX && c[0] < maxX && c[1] > minY && c[1] < maxY).map((c) => [...tx([c[0], c[1]]), c[2]] as const),
    width: maxX - minX,
    depth: maxY - minY,
    skipped,
  };
}

export function count(into: Record<string, number>, name: string, n = 1): void {
  if (n > 0) into[name] = (into[name] ?? 0) + n;
}
