import { camera, convexHull, dot, type P2, type V3 } from './projection.ts';

type Tone = 'part' | 'dark' | 'accent' | 'bed' | 'ghost';

interface BoxOpts {
  readonly slots?: 'x' | 'y' | 'z';
  readonly slotCount?: number;
  readonly motor?: boolean;
  readonly grid?: number;
  readonly tslots?: { readonly axis: 'x' | 'y'; readonly count: number };
  readonly bias?: number;
  readonly rings?: readonly number[];
}

type Item =
  | { readonly kind: 'box'; readonly b: readonly [number, number, number, number, number, number]; readonly tone: Tone; readonly opts: BoxOpts; readonly d: number }
  | { readonly kind: 'cyl'; readonly axis: 'x' | 'y' | 'z'; readonly c: V3; readonly r: number; readonly len: number; readonly tone: Tone; readonly opts: BoxOpts; readonly d: number }
  | { readonly kind: 'lines'; readonly pts: readonly V3[]; readonly cls: string; readonly d: number };

export interface DrawingPath {
  readonly d: string;
  readonly cls: string;
}

export interface MachineDrawing {
  readonly viewBox: string;
  readonly paths: readonly DrawingPath[];
}

export class Drawing {
  readonly cam = camera(-36, 30);
  readonly items: Item[] = [];
  P(p: V3): P2 {
    return [dot(p, this.cam.r), -dot(p, this.cam.u)];
  }
  depth(p: V3): number {
    return dot(p, this.cam.c);
  }
  box([ax0, ay0, az0]: V3, [ax1, ay1, az1]: V3, tone: Tone = 'part', opts: BoxOpts = {}): this {
    const [x0, x1] = ax0 <= ax1 ? [ax0, ax1] : [ax1, ax0];
    const [y0, y1] = ay0 <= ay1 ? [ay0, ay1] : [ay1, ay0];
    const [z0, z1] = az0 <= az1 ? [az0, az1] : [az1, az0];
    this.items.push({ kind: 'box', b: [x0, y0, z0, x1, y1, z1], tone, opts, d: this.depth([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]) + (opts.bias ?? 0) });
    return this;
  }
  cyl(axis: 'x' | 'y' | 'z', c: V3, dimensions: { radius: number; length: number; tone?: Tone }, opts: BoxOpts = {}): this {
    const { radius: r, length: len, tone = 'part' } = dimensions;
    const mid: [number, number, number] = [c[0], c[1], c[2]];
    const ai = 'xyz'.indexOf(axis);
    mid[ai] = (mid[ai] as number) + len / 2;
    this.items.push({ kind: 'cyl', axis, c, r, len, tone, opts, d: this.depth(mid) + (opts.bias ?? 0) });
    return this;
  }
  lines(pts: readonly V3[], cls = 'detail'): this {
    this.items.push({ kind: 'lines', pts, cls, d: this.depth(pts[0] as V3) });
    return this;
  }
  extrusion(axis: 'x' | 'y' | 'z', [x, y, z]: V3, dimensions: { length: number; width: number; height: number; tone?: Tone }, opts: BoxOpts = {}): this {
    const { length: len, width: w, height: hgt, tone = 'part' } = dimensions;
    if (axis === 'x') return this.box([x, y, z], [x + len, y + w, z + hgt], tone, { ...opts, slots: axis });
    if (axis === 'y') return this.box([x, y, z], [x + w, y + len, z + hgt], tone, { ...opts, slots: axis });
    return this.box([x, y, z], [x + w, y + hgt, z + len], tone, { ...opts, slots: axis });
  }
  stepper([x, y, z]: V3, facing: 'z' | '-y' | 'x' | '-x' | 'y', size = 42): this {
    const s = size / 2;
    if (facing === 'z') {
      this.box([x - s, y - s, z], [x + s, y + s, z + size * 0.9], 'dark', { motor: true });
      this.cyl('z', [x, y, z + size * 0.9], { radius: 11, length: 2 });
      this.cyl('z', [x, y, z + size * 0.9 + 2], { radius: 2.5, length: 10 });
    }
    if (facing === '-y') {
      this.box([x - s, y, z - s], [x + s, y + size * 0.9, z + s], 'dark', { motor: true });
      this.cyl('y', [x, y - 2, z], { radius: 11, length: 2 });
    }
    if (facing === 'x') {
      this.box([x - size * 0.9, y - s, z - s], [x, y + s, z + s], 'dark', { motor: true });
      this.cyl('x', [x, y, z], { radius: 11, length: 2 });
    }
    if (facing === '-x') {
      this.box([x, y - s, z - s], [x + size * 0.9, y + s, z + s], 'dark', { motor: true });
      this.cyl('x', [x - 2, y, z], { radius: 11, length: 2 });
    }
    if (facing === 'y') {
      this.box([x - s, y - size * 0.9, z - s], [x + s, y, z + s], 'dark', { motor: true });
      this.cyl('y', [x, y, z], { radius: 11, length: 2 });
    }
    return this;
  }
  router(x: number, y: number, zTip: number, style: 'router' | 'spindle' = 'router'): this {
    if (style === 'router') {
      this.cyl('z', [x, y, zTip], { radius: 1.6, length: 14 });
      this.cyl('z', [x, y, zTip + 12], { radius: 9, length: 16 });
      this.cyl('z', [x, y, zTip + 26], { radius: 44, length: 150, tone: 'accent' }, { rings: [0.18, 0.72, 0.84] });
      this.cyl('z', [x, y, zTip + 176], { radius: 34, length: 40, tone: 'dark' }, { rings: [0.5] });
    } else {
      this.cyl('z', [x, y, zTip], { radius: 1.6, length: 14 });
      this.cyl('z', [x, y, zTip + 12], { radius: 11, length: 12 });
      this.cyl('z', [x, y, zTip + 22], { radius: 40, length: 170, tone: 'accent' }, { rings: [0.12, 0.88] });
      this.cyl('z', [x, y, zTip + 172], { radius: 20, length: 14 });
      this.cyl('y', [x + 18, y - 34, zTip + 140], { radius: 4, length: 10 });
      this.cyl('y', [x - 18, y - 34, zTip + 140], { radius: 4, length: 10 });
    }
    return this;
  }

  path(pts: readonly P2[], close = true): string {
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('') + (close ? 'Z' : '');
  }

  render(pad = 18): MachineDrawing {
    const items = [...this.items].sort((a, b) => a.d - b.d);
    const out: DrawingPath[] = [];
    const all: P2[] = [];
    const boxes = items.filter((it): it is Extract<Item, { kind: 'box' }> => it.kind === 'box' && it.tone !== 'ghost');
    if (boxes.length > 0) {
      const x0 = Math.min(...boxes.map((b) => b.b[0]));
      const x1 = Math.max(...boxes.map((b) => b.b[3]));
      const y0 = Math.min(...boxes.map((b) => b.b[1]));
      const y1 = Math.max(...boxes.map((b) => b.b[4]));
      const g = 40;
      const pts: V3[] = [[x0 - g, y0 - g * 2, 0], [x1 + g, y0 - g * 2, 0], [x1 + g, y1 + g, 0], [x0 - g, y1 + g, 0]];
      out.push({ d: this.path(pts.map((p) => this.P(p))), cls: 'ground' });
    }
    for (const it of items) {
      if (it.kind === 'box') this.drawBox(it, out, all);
      else if (it.kind === 'cyl') this.drawCyl(it, out, all);
      else {
        const pp = it.pts.map((p) => this.P(p));
        all.push(...pp);
        out.push({ d: this.path(pp, false), cls: it.cls });
      }
    }
    let minx = Infinity;
    let maxx = -Infinity;
    let miny = Infinity;
    let maxy = -Infinity;
    for (const [x, y] of all) {
      minx = Math.min(minx, x);
      maxx = Math.max(maxx, x);
      miny = Math.min(miny, y);
      maxy = Math.max(maxy, y);
    }
    return { viewBox: `${(minx - pad).toFixed(1)} ${(miny - pad).toFixed(1)} ${(maxx - minx + pad * 2).toFixed(1)} ${(maxy - miny + pad * 2).toFixed(1)}`, paths: out };
  }

  drawBox(it: Extract<Item, { kind: 'box' }>, out: DrawingPath[], all: P2[]): void {
    const [x0, y0, z0, x1, y1, z1] = it.b;
    const c = this.cam.c;
    const faces: [string, V3, V3[]][] = [
      ['top', [0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]],
      ['bot', [0, 0, -1], [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]]],
      ['front', [0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
      ['back', [0, 1, 0], [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]],
      ['left', [-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]],
      ['right', [1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]],
    ];
    for (const [name, n, pts] of faces) {
      if (dot(n, c) <= 1e-6) continue;
      const shade = name === 'top' ? 's1' : name === 'front' || name === 'back' ? 's2' : 's3';
      const pp = pts.map((p) => this.P(p));
      all.push(...pp);
      out.push({ d: this.path(pp), cls: `face ${it.tone} ${shade}` });
      if (it.opts.slots !== undefined && name !== 'bot') this.slotLines(it, name, out);
      if (it.opts.motor === true && name === 'top') {
        const inset = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        const [p0, p1, p2, p3] = pts as [V3, V3, V3, V3];
        const q = [inset(p0, p2, 0.12), inset(p1, p3, 0.12), inset(p2, p0, 0.12), inset(p3, p1, 0.12)];
        out.push({ d: this.path(q.map((p) => this.P(p))), cls: 'detail faint' });
      }
      if (it.opts.grid !== undefined && name === 'top') this.gridLines(it, out);
      if (it.opts.tslots !== undefined && name === 'top') this.tslotLines(it, out);
    }
  }

  slotLines(it: Extract<Item, { kind: 'box' }>, face: string, out: DrawingPath[]): void {
    const [x0, y0, z0, x1, y1, z1] = it.b;
    const ax = it.opts.slots;
    const n = it.opts.slotCount ?? 1;
    const seg = (a: V3, b: V3): void => {
      out.push({ d: this.path([this.P(a), this.P(b)], false), cls: 'detail faint' });
    };
    for (let k = 1; k <= n; k++) {
      const t = k / (n + 1);
      if (ax === 'x') {
        if (face === 'top') seg([x0, y0 + (y1 - y0) * t, z1], [x1, y0 + (y1 - y0) * t, z1]);
        if (face === 'front' || face === 'back') {
          const y = face === 'front' ? y0 : y1;
          seg([x0, y, z0 + (z1 - z0) * t], [x1, y, z0 + (z1 - z0) * t]);
        }
      } else if (ax === 'y') {
        if (face === 'top') seg([x0 + (x1 - x0) * t, y0, z1], [x0 + (x1 - x0) * t, y1, z1]);
        if (face === 'left' || face === 'right') {
          const x = face === 'left' ? x0 : x1;
          seg([x, y0, z0 + (z1 - z0) * t], [x, y1, z0 + (z1 - z0) * t]);
        }
      } else {
        this.verticalSlots(it, face, t, seg);
      }
    }
  }

  verticalSlots(it: Extract<Item, { kind: 'box' }>, face: string, t: number, seg: (a: V3, b: V3) => void): void {
    const [x0, y0, z0, x1, y1, z1] = it.b;
    if (face === 'front' || face === 'back') {
      const y = face === 'front' ? y0 : y1;
      seg([x0 + (x1 - x0) * t, y, z0], [x0 + (x1 - x0) * t, y, z1]);
    }
    if (face === 'left' || face === 'right') {
      const x = face === 'left' ? x0 : x1;
      seg([x, y0 + (y1 - y0) * t, z0], [x, y0 + (y1 - y0) * t, z1]);
    }
  }

  gridLines(it: Extract<Item, { kind: 'box' }>, out: DrawingPath[]): void {
    const [x0, y0, , x1, y1, z1] = it.b;
    const s = it.opts.grid as number;
    const parts: string[] = [];
    const seg = (a: V3, b: V3): void => {
      const p = this.P(a);
      const q = this.P(b);
      parts.push(`M${p[0].toFixed(1)} ${p[1].toFixed(1)}L${q[0].toFixed(1)} ${q[1].toFixed(1)}`);
    };
    for (let x = x0 + s; x < x1 - 1; x += s) seg([x, y0, z1], [x, y1, z1]);
    for (let y = y0 + s; y < y1 - 1; y += s) seg([x0, y, z1], [x1, y, z1]);
    out.push({ d: parts.join(''), cls: 'detail faint' });
  }

  tslotLines(it: Extract<Item, { kind: 'box' }>, out: DrawingPath[]): void {
    const [x0, y0, , x1, y1, z1] = it.b;
    const { axis, count } = it.opts.tslots as { axis: 'x' | 'y'; count: number };
    const parts: string[] = [];
    const seg = (a: V3, b: V3): void => {
      const p = this.P(a);
      const q = this.P(b);
      parts.push(`M${p[0].toFixed(1)} ${p[1].toFixed(1)}L${q[0].toFixed(1)} ${q[1].toFixed(1)}`);
    };
    for (let k = 1; k <= count; k++) {
      const t = k / (count + 1);
      for (const o of [-5, 5]) {
        if (axis === 'y') seg([x0 + (x1 - x0) * t + o, y0, z1], [x0 + (x1 - x0) * t + o, y1, z1]);
        else seg([x0, y0 + (y1 - y0) * t + o, z1], [x1, y0 + (y1 - y0) * t + o, z1]);
      }
    }
    out.push({ d: parts.join(''), cls: 'detail' });
  }

  drawCyl(it: Extract<Item, { kind: 'cyl' }>, out: DrawingPath[], all: P2[]): void {
    const { axis, c, r, len } = it;
    const ai = 'xyz'.indexOf(axis);
    const u: V3 = axis === 'z' ? [1, 0, 0] : [0, 0, 1];
    const v: V3 = axis === 'x' ? [0, 1, 0] : axis === 'y' ? [1, 0, 0] : [0, 1, 0];
    const ring = (t: number): V3[] =>
      Array.from({ length: 36 }, (_, k) => {
        const a = (k / 36) * Math.PI * 2;
        const p: [number, number, number] = [c[0], c[1], c[2]];
        p[ai] = (p[ai] as number) + t;
        return [p[0] + r * (Math.cos(a) * u[0] + Math.sin(a) * v[0]), p[1] + r * (Math.cos(a) * u[1] + Math.sin(a) * v[1]), p[2] + r * (Math.cos(a) * u[2] + Math.sin(a) * v[2])] as V3;
      });
    const r0 = ring(0);
    const r1 = ring(len);
    const pts = [...r0, ...r1].map((p) => this.P(p));
    all.push(...pts);
    out.push({ d: this.path(convexHull(pts)), cls: `face ${it.tone} s2` });
    const axisDir: [number, number, number] = [0, 0, 0];
    axisDir[ai] = 1;
    const capFront = dot(axisDir, this.cam.c) > 0 ? r1 : r0;
    for (const t of it.opts.rings ?? []) {
      const rr = ring(len * t);
      let d = '';
      let pen = false;
      for (let k = 0; k <= 36; k++) {
        const a = ((k % 36) / 36) * Math.PI * 2;
        const n: V3 = [Math.cos(a) * u[0] + Math.sin(a) * v[0], Math.cos(a) * u[1] + Math.sin(a) * v[1], Math.cos(a) * u[2] + Math.sin(a) * v[2]];
        if (dot(n, this.cam.c) > 0) {
          const p = this.P(rr[k % 36] as V3);
          d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
          pen = true;
        } else pen = false;
      }
      if (d !== '') out.push({ d, cls: 'detail faint' });
    }
    if (Math.abs(dot(axisDir, this.cam.c)) > 0.02) out.push({ d: this.path(capFront.map((p) => this.P(p))), cls: `face ${it.tone} s1` });
  }
}
