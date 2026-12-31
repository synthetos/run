/**
 * Sample G-code files for the Run view's preview: generated in the browser,
 * so nothing is fetched. They exist to show the preview and the job card;
 * they are examples, not tested programs, and nothing here can send them to
 * a machine (Phase 1 has no Start).
 */
export interface Sample {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly text: () => string;
}

const f = (n: number): string => (Math.round(n * 1000) / 1000).toString();

/** A 168 × 108 mm mounting plate on 200 × 140 × 6.35 mm stock: four drilled holes (T5), a centre pocket and a profile with tabs (T1). */
function mountingPlate(): string {
  const out: string[] = [
    '(mounting-plate.nc - sample - 3 operations)',
    '(Units mm. Work zero: front-left corner, top of stock.)',
    '(Stock 200 x 140 x 6.35)',
    'G21 G90 G17 G94',
    '(01 Drill mounting holes - T5 5 mm drill)',
    'T5 M6',
    'S10000 M3',
    'G0 Z5',
  ];
  for (const [x, y] of [[25, 25], [175, 25], [175, 115], [25, 115]] as const) {
    out.push(`G0 X${f(x)} Y${f(y)}`);
    for (const z of [-2, -4, -7.35]) out.push(`G1 Z${f(z)} F150`, 'G0 Z1');
    out.push('G0 Z5');
  }
  out.push('(02 Clear the centre pocket - T1 3.175 mm end mill)', 'M5', 'G0 Z15', 'T1 M6', 'S18000 M3', 'G0 Z5');
  const [x0, y0, x1, y1] = [60, 45, 140, 95];
  const step = 1.3;
  for (const z of [-1, -2, -3]) {
    out.push(`G0 X${f(x0)} Y${f(y0)}`, `G1 Z${f(z)} F300`);
    let dir = 1;
    for (let y = y0; y <= y1 + 1e-9; y += step) {
      out.push(`G1 X${f(dir > 0 ? x1 : x0)} Y${f(y)} F1500`);
      if (y + step <= y1 + 1e-9) out.push(`G1 Y${f(y + step)}`);
      dir = -dir;
    }
    out.push(`G1 X${f(x0)} Y${f(y0)}`, `G1 X${f(x1)}`, `G1 Y${f(y1)}`, `G1 X${f(x0)}`, `G1 Y${f(y0)}`, 'G0 Z5');
  }
  out.push('(03 Cut out with tabs - T1 3.175 mm end mill)');
  const r = 1.5875;
  const [px0, py0, px1, py1] = [16 - r, 16 - r, 184 + r, 124 + r];
  for (const z of [-1.5, -3, -4.5, -6, -6.6]) {
    out.push(`G0 X${f(px0)} Y${f(py0)}`, `G1 Z${f(z)} F300`);
    const tabs = z < -5.5;
    const edge = (x: number, y: number, along: 'x' | 'y', from: number, to: number): void => {
      if (!tabs) {
        out.push(along === 'x' ? `G1 X${f(to)} Y${f(y)} F1200` : `G1 X${f(x)} Y${f(to)} F1200`);
        return;
      }
      const mid = (from + to) / 2;
      const a = mid - 4 * Math.sign(to - from);
      const b = mid + 4 * Math.sign(to - from);
      out.push(along === 'x' ? `G1 X${f(a)} Y${f(y)} F1200` : `G1 X${f(x)} Y${f(a)} F1200`);
      out.push(`G1 Z${f(-5.35)}`);
      out.push(along === 'x' ? `G1 X${f(b)}` : `G1 Y${f(b)}`);
      out.push(`G1 Z${f(z)}`);
      out.push(along === 'x' ? `G1 X${f(to)}` : `G1 Y${f(to)}`);
    };
    edge(px0, py0, 'x', px0, px1);
    edge(px1, py0, 'y', py0, py1);
    edge(px1, py1, 'x', px1, px0);
    edge(px0, py1, 'y', py1, py0);
    out.push('G0 Z5');
  }
  out.push('M5', 'G0 Z15', 'G0 X0 Y0', 'M30');
  return `${out.join('\n')}\n`;
}

/** A small engraved square with rounded corners: one tool, arcs. */
function testSquare(): string {
  const out: string[] = ['(test-square.nc - sample - 40 mm square, 2 mm corner arcs)', '(Single tool: the 3.175 mm end mill is already in the spindle.)', 'G21 G90 G17 G94', 'S16000 M3', 'G0 Z5', 'G0 X2 Y0'];
  for (const z of [-0.5, -1]) {
    out.push(`G1 Z${f(z)} F200`, 'G1 X38 F900', 'G3 X40 Y2 I0 J2', 'G1 Y38', 'G3 X38 Y40 I-2 J0', 'G1 X2', 'G3 X0 Y38 I0 J-2', 'G1 Y2', 'G3 X2 Y0 I2 J0');
  }
  out.push('G0 Z5', 'M5', 'G0 X0 Y0', 'M30');
  return `${out.join('\n')}\n`;
}

export const SAMPLES: readonly Sample[] = [
  { id: 'mounting-plate', name: 'mounting-plate.nc', title: 'Mounting plate', text: mountingPlate },
  { id: 'test-square', name: 'test-square.nc', title: 'Test square', text: testSquare },
];

const texts = SAMPLES.map((s) => s.text());

/** True for the exact bytes of one of the sample files. */
export function isSampleFile(bytes: Uint8Array): boolean {
  return texts.some((text) => bytes.length === text.length && new TextDecoder().decode(bytes) === text);
}

export function sampleFile(sample: Sample): File {
  return new File([sample.text()], sample.name, { type: 'text/plain' });
}

export { fileFacts, type FileFacts } from '../gcode-worker/fileFacts.ts';
