export type V3 = readonly [number, number, number];
export type P2 = readonly [number, number];

interface Camera {
  readonly r: V3;
  readonly c: V3;
  readonly u: V3;
}

const rad = (d: number): number => (d * Math.PI) / 180;
export const dot = (p: V3, v: V3): number => p[0] * v[0] + p[1] * v[1] + p[2] * v[2];

export function camera(az: number, el: number): Camera {
  const a = rad(az);
  const e = rad(el);
  return {
    r: [Math.cos(a), Math.sin(a), 0],
    c: [Math.cos(e) * Math.sin(a), -Math.cos(e) * Math.cos(a), Math.sin(e)],
    u: [-Math.sin(e) * Math.sin(a), Math.sin(e) * Math.cos(a), Math.cos(e)],
  };
}

export function convexHull(points: readonly P2[]): P2[] {
  const p = points.map((q) => [q[0], q[1]] as P2).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: P2, a: P2, b: P2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: P2[] = [];
  const upper: P2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2] as P2, lower[lower.length - 1] as P2, q) <= 0) lower.pop();
    lower.push(q);
  }
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2] as P2, upper[upper.length - 1] as P2, q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
