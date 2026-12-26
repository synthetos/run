export type Pt2 = readonly [number, number];

export function signedArea(poly: readonly Pt2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i] as Pt2;
    const q = poly[(i + 1) % poly.length] as Pt2;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

const cross = (o: Pt2, a: Pt2, b: Pt2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const inside = (p: Pt2, a: Pt2, b: Pt2, c: Pt2): boolean => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;

function isEar(at: (i: number) => Pt2, k: number, count: number): boolean {
  const prev = (k + count - 1) % count;
  const next = (k + 1) % count;
  const a = at(prev);
  const b = at(k);
  const c = at(next);
  if (cross(a, b, c) <= 0) return false;
  for (let m = 0; m < count; m++) {
    if (m === k || m === prev || m === next) continue;
    if (inside(at(m), a, b, c)) return false;
  }
  return true;
}

/**
 * Ear clipping of a simple polygon (counter-clockwise), as triangle index triples. Degenerate input
 * (fewer than three points, or no ear found) yields what it can and stops; it never loops forever.
 */
export function triangulate(poly: readonly Pt2[]): number[] {
  const n = poly.length;
  if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i);
  if (signedArea(poly) < 0) idx.reverse();
  const out: number[] = [];
  const at = (k: number): Pt2 => poly[idx[k] as number] as Pt2;
  let guard = 0;
  while (idx.length > 3 && guard < n * n) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      guard++;
      if (!isEar(at, k, idx.length)) continue;
      out.push(idx[(k + idx.length - 1) % idx.length] as number, idx[k] as number, idx[(k + 1) % idx.length] as number);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push(idx[0] as number, idx[1] as number, idx[2] as number);
  return out;
}
