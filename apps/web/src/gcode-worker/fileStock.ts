import { parseLine } from '@synthetos/gcode';

export interface FileStock {
  readonly line: number;
  readonly width: number;
  readonly depth: number;
  readonly thickness: number;
}

function dimensions(line: string, index: number): FileStock | null {
  const plain = /^\(Stock\s+([\d.]+)\s*x\s*([\d.]+)\s*x\s*([\d.]+)\s*\)$/i.exec(line);
  const block = /^\(STOCK\/BLOCK,([^()]*)\)$/i.exec(line);
  const parts = plain?.slice(1) ?? block?.[1]?.split(',').map(n => n.trim());
  if (!parts || parts.length !== (plain ? 3 : 6) || !parts.every(n => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(n))) return null;
  // The last three CutViewer numbers are offsets. Never use them to set zero.
  const [width = 0, depth = 0, thickness = 0] = parts.map(Number);
  if (![width, depth, thickness].every(n => n > 0 && n <= 10000) || thickness < 0.1) return null;
  return { width, depth, thickness, line: index + 1 };
}

function conflicts(a: FileStock | null, b: FileStock): boolean {
  return a !== null && (a.width !== b.width || a.depth !== b.depth || a.thickness !== b.thickness);
}

function needsLexing(raw: string, moved: boolean): boolean {
  return moved ? /g\s*0*20/i.test(raw) : /[gxyzabc]/i.test(raw);
}

function motion(letter: string, value: number) {
  return 'XYZABC'.includes(letter) || (letter === 'G' && ((value >= 0 && value <= 3) || value === 28 || value === 28.2 || value === 30));
}

/** Only explicit stock headers in unambiguously metric files. Display only. */
export function fileStock(lines: readonly string[]): FileStock | null {
  let stock: FileStock | null = null;
  let mm = false;
  let moved = false;
  for (const [index, raw] of lines.entries()) {
    if (/^\s*\(stock(?:\/block,|\s+[+\-.\d])/i.test(raw)) {
      const next = dimensions(raw.trim(), index);
      if (!next || conflicts(stock, next)) return null;
      stock ??= next;
    }
    if (!needsLexing(raw, moved)) continue;
    for (const { letter, value } of parseLine(raw).words) {
      if (letter === 'G') {
        if (value === 20) return null;
        if (value === 21) mm = true;
      }
      if (motion(letter, value)) {
        if (!stock || !mm) return null;
        moved = true;
      }
    }
  }
  return mm ? stock : null;
}
