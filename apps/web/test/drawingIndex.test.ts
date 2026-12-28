import { expect, it, vi } from 'vitest';
import { parseDxfOutline } from '../src/workspace/dxfOutline.ts';

const dxf = (lines: string) => '0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n10\n0\n20\n0\n40\n10\n' + lines + '0\nENDSEC\n0\nEOF\n';
const segment = (a: number, b: number, c: number, d: number) => `0\nLINE\n10\n${a}\n20\n${b}\n11\n${c}\n21\n${d}\n`;

it('indexes disconnected endpoints once instead of rescanning every remaining line', () => {
  const n = 200;
  const text = dxf(Array.from({ length: n }, (_, i) => segment(i, 1, i, 2)).join(''));
  const key = vi.spyOn(Number.prototype, 'toFixed');
  try {
    const drawing = parseDxfOutline(text);
    expect(key.mock.calls.length).toBeLessThanOrEqual(n * 8);
    expect(drawing.width).toBe(20);
  } finally {
    key.mockRestore();
  }
});

it('joins rounded endpoints in file order, including reversed branches', () => {
  const lines = segment(0, 0, 3, 0) + segment(3, 4, 3.0001, 0) + segment(3, 0, 6, 6) + segment(3, 4, 0, 0);
  expect(parseDxfOutline(dxf(lines)).outline).toEqual([[0, 0], [3, 0], [3, 4]]);
});

it('parses the same blob in a drawing worker and returns the original refusal', async () => {
  const { draw } = await import('../src/gcode-worker/drawing.ts');
  const input = dxf(segment(0, 0, 3, 0) + segment(3, 0, 0, 4) + segment(0, 4, 0, 0));
  const name = 'test.dxf';
  expect(await draw({ type: 'outline', name, file: new Blob([input]) })).toEqual({ parsed: parseDxfOutline(input) });
  expect(await draw({ type: 'outline', name, file: new Blob() })).toEqual({ error: 'No closed outline or circle was found in the file.' });
});
