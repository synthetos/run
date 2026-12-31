export const DEMO_FILE_NAME = 'name-plate.nc';

export const demoNumber = (n: number): string => (Math.round(n * 1000) / 1000).toString();
const TOOL_R = 3.175;
const POCKET = { x0: 60, y0: 45, x1: 120, y1: 75, depth: 1.5 };
const ENGRAVE_Z = -2.1;
const FEED = { plunge: 300, pocket: 1000, engrave: 800 };
const SAFE = 'G0 Z5';

/** The pocket: a zigzag at 0.6 D stepover inside the wall by the tool radius, two passes, then the wall. */
function pocket(out: string[]): void {
  const [x0, y0, x1, y1] = [POCKET.x0 + TOOL_R, POCKET.y0 + TOOL_R, POCKET.x1 - TOOL_R, POCKET.y1 - TOOL_R];
  const step = 3.8;
  for (const z of [-POCKET.depth / 2, -POCKET.depth]) {
    out.push(`G0 X${demoNumber(x0)} Y${demoNumber(y0)}`, `G1 Z${demoNumber(z)} F${FEED.plunge}`);
    let dir = 1;
    for (let y = y0; y <= y1 + 1e-9; y += step) {
      out.push(`G1 X${demoNumber(dir > 0 ? x1 : x0)} Y${demoNumber(y)} F${FEED.pocket}`);
      if (y + step <= y1 + 1e-9) out.push(`G1 Y${demoNumber(y + step)}`);
      dir = -dir;
    }
    out.push(`G1 X${demoNumber(x0)} Y${demoNumber(y1)}`, `G1 Y${demoNumber(y0)}`, `G1 X${demoNumber(x1)}`, `G1 Y${demoNumber(y1)}`, `G1 X${demoNumber(x0)}`, SAFE);
  }
}

/**
 * "run" from the wordmark geometry (brand/wordmarkGeometry.ts: x 4..60, y 16..40, y down) at half scale, centred in
 * the pocket. The picture is kept as drawn, so an SVG clockwise arc (sweep 1) is G2 and sweep 0 is G3.
 */
function engrave(out: string[]): void {
  const s = 0.5;
  const gx = (x: number): number => 90 + (x - 32) * s;
  const gy = (y: number): number => 60 - (y - 28) * s;
  const to = (x: number, y: number): string => `X${demoNumber(gx(x))} Y${demoNumber(gy(y))}`;
  const start = (x: number, y: number): void => { out.push(`G0 ${to(x, y)}`, `G1 Z${demoNumber(ENGRAVE_Z)} F${FEED.plunge}`); };
  const line = (x: number, y: number): void => { out.push(`G1 ${to(x, y)} F${FEED.engrave}`); };
  /** An arc to `end` whose centre is `i` geometry units right of the start (the three arcs all start level with their centre). */
  const arc = (code: 'G2' | 'G3', end: readonly [number, number], i: number): void => { out.push(`${code} ${to(end[0], end[1])} I${demoNumber(i * s)} J0 F${FEED.engrave}`); };
  // r: stem, then the shoulder (M4 25 a9 9 0 0 1 9 -9: centre (13, 25)).
  start(4, 40); line(4, 16); out.push(SAFE);
  start(4, 25); arc('G2', [13, 16], 9); out.push(SAFE);
  // u: right stem to the baseline, then the left stem and the bowl (a8 8 0 0 0 16 0: centre (28, 32)).
  start(36, 16); line(36, 40); out.push(SAFE);
  start(20, 16); line(20, 32); arc('G3', [36, 32], 8); line(36, 16); out.push(SAFE);
  // n: the stem (solid here; dotted only in the logo), then the arch (a8 8 0 0 1 16 0: centre (52, 24)) and the right stem.
  start(44, 16); line(44, 40); out.push(SAFE);
  start(44, 24); arc('G2', [60, 24], 8); line(60, 40); out.push(SAFE);
}

export function demoGcode(number: number): string {
  const out: string[] = [
    `(${DEMO_FILE_NAME} - demo - 2 operations)`,
    '(Units mm. Work zero: stock front-left corner, top. Stock 180 x 120 x 6.35 MDF.)',
    'G21 G90 G17 G94',
    `(01 Pocket - T${number} 6.35 mm end mill)`,
    `T${number} M6`,
    'S16000 M3',
    SAFE,
  ];
  pocket(out);
  out.push(`(02 Engrave run - T${number} 6.35 mm end mill)`);
  engrave(out);
  out.push('M5', 'G0 Z15', 'G0 X0 Y0', 'M30');
  return `${out.join('\n')}\n`;
}

/** Match the generated program including its assigned slot. A file name or a copied
 * comment alone never changes placement. */
export function isDemoProgram(program: string): boolean {
  return programSlot(program) !== null;
}

function programSlot(program: string): number | null {
  const slot = /^T(\d+) M6$/m.exec(program);
  return slot !== null && program === demoGcode(Number(slot[1])) ? Number(slot[1]) : null;
}

/** The T number of the demo program these bytes are, or null for any other file. */
export function demoSlot(bytes: Uint8Array | undefined): number | null {
  return !!bytes && bytes.length <= demoGcode(Number.MAX_SAFE_INTEGER).length ? programSlot(new TextDecoder().decode(bytes)) : null;
}

export const isDemoFile = (bytes: Uint8Array | undefined): boolean => demoSlot(bytes) !== null;

/** A stored project file that is the demo program, told by its name and exact size (its bytes are not loaded). */
export function looksLikeDemoFile(file: { readonly name: string; readonly size: number }): boolean {
  return file.name === DEMO_FILE_NAME && [1, 10, 100].some((slot) => demoGcode(slot).length === file.size);
}

export const DEMO_ZERO = 'The file places work zero at the front-left corner of the stock top.';
