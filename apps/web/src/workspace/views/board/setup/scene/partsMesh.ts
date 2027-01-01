import type { Point } from '../../picture/scene3d.ts';
import type { Part } from '../types.ts';
import { shapes } from './shapes.ts';

function quad(out: number[], rgb: Point, [a, b, c, d]: [Point, Point, Point, Point]) {
  for (const p of [a, b, c, a, c, d]) out.push(...p, ...rgb);
}

export function solid(out: number[], kind: Part['kind'], [x, y, z]: Point, scale = shapes[kind].scale) {
  for (const [round, u, v, w, a, b, c, r, g, blue, n] of shapes[kind].solids) {
    const rgb: Point = [r, g, blue];
    const p = (dx: number, dy: number, dz: number): Point => [
      x + (u + dx) * scale,
      y + (v + dy) * scale,
      z + (w + dz) * scale,
    ];
    const ring = (i: number, top: boolean): Point => {
      if (!round) return p(i === 0 || i === 3 ? -a / 2 : a / 2, top ? b : 0, i < 2 ? c / 2 : -c / 2);
      const t = (i * 2 * Math.PI) / n;
      const radius = top ? b : a;
      return p(radius * Math.cos(t), top ? c : 0, -radius * Math.sin(t));
    };
    const sides = n || 4;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      quad(out, rgb, [ring(i, false), ring(j, false), ring(j, true), ring(i, true)]);
      out.push(...p(0, round ? c : b, 0), ...rgb, ...ring(i, true), ...rgb, ...ring(j, true), ...rgb);
    }
  }
}

function wire(out: number[], [a, b, c, d]: [Point, Point, Point, Point], r: number) {
  function at(t: number, k: number): Point {
    const u = 1 - t;
    const v = (i: number) => u ** 3 * a[i]! + 3 * t * u * u * b[i]! + 3 * t * t * u * c[i]! + t ** 3 * d[i]!;
    return [v(0) + r * Math.cos((k * Math.PI) / 3), v(1) + r * Math.sin((k * Math.PI) / 3), v(2)];
  }
  for (let i = 0; i < 14; i++)
    for (let j = 0; j < 6; j++) {
      const t = i / 14,
        s = (i + 1) / 14;
      quad(out, [168, 180, 190], [at(t, j), at(s, j), at(s, j + 1), at(t, j + 1)]);
    }
}

export function leads(
  out: number[],
  kind: Part['kind'],
  [x, h, z]: Point,
  { holes, edge }: { holes: number[]; edge: number },
) {
  const motor = kind === 'motor';
  const dir = Math.sign(edge);
  const reach = shapes[kind].halfWidth * shapes[kind].scale;
  holes.forEach((hole, i) => {
    const to = x + (i - (holes.length - 1) / 2) * (motor ? 2.2 : 1.2);
    const up = h + (motor ? 5 : 2);
    wire(
      out,
      [
        [hole, 4, edge - dir * 3],
        [hole, 4, edge + dir * 4],
        [to, up, z - dir * (reach + 6)],
        [to, up, z - dir * reach * 0.85],
      ],
      motor ? 0.62 : 0.42,
    );
  });
}
