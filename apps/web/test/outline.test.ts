import { expect, it } from 'vitest';
import { MAX_OUTLINE_BYTES, OutlineError, parseDxfOutline, parseOutline, parseSvgOutline } from '../src/workspace/outline.ts';

const dxf = (...entities: (string | number)[]) =>
  [0, 'SECTION', 2, 'ENTITIES', ...entities, 0, 'ENDSEC', 0, 'EOF'].join('\r\n');

it('keeps SVG winding after Y inversion and closes a relative subpath at its own start', () => {
  const svg = '<path d="M-4,3 0,3 0,4z m-2,5 h12 v7 H-6 Z"/>' +
    '<circle cx="-6" cy="12" r="1"/><ellipse cx="4" cy="9" rx="4" ry="2"/>' +
    '<line/><TEXT/><text/><g><image/></g><use/>';
  expect(parseOutline('part.svg', svg)).toEqual({
    outline: [[0, 7], [12, 7], [12, 0], [0, 0]], width: 12, depth: 7,
    holes: [[10, 6, 3]], skipped: { line: 1, text: 2, image: 1, use: 1 },
  });
});

it('takes curve endpoints in order and counts one chord per curve, including implicit repeats', () => {
  const d = 'M1 1 C2 3 3 4 5 1 s2 2 1 2 Q6 8 4 6 t-2 0 -1 -2 A2 2 0 0 1 1 2';
  expect(parseSvgOutline(`<path d='${d}'/>`)).toEqual({
    outline: [[0, 5], [4, 5], [5, 3], [3, 0], [1, 0], [0, 2], [0, 4]],
    width: 5, depth: 5, holes: [], skipped: { curves: 6 },
  });
});

it('retains the first equal-area polygon, dropping incomplete point pairs and invalid path coordinates', () => {
  const svg = '<polyline points="5 5 5 7 9 7 9 5 42"/><rect width="2" height="4"/><path d="M0 0 L90 0 90"/>';
  expect(parseSvgOutline(svg)).toEqual({
    outline: [[0, 2], [0, 0], [4, 0], [4, 2]], width: 4, depth: 2, holes: [], skipped: {},
  });
});

it('uses the largest circle as the plate and keeps the 48 sampled vertices in order', () => {
  const plate = parseSvgOutline('<circle cx="4" cy="3" r="1"/><circle cx="5" cy="5" r="5"/>');
  expect(plate.outline).toHaveLength(48);
  expect(plate.outline[0]).toEqual([10, 5]);
  expect(plate.outline[12]).toEqual([5, 0]);
  expect([plate.width, plate.depth, plate.holes]).toEqual([10, 10, [[4, 7, 1]]]);
});

it('reads consecutive DXF vertices and internal holes without flipping Y or counting unrelated sections', () => {
  const drawing = dxf(
    0, 'POLYLINE', 70, 1, 0, 'VERTEX', 10, -5, 20, 1, 0, 'VERTEX', 10, 0,
    0, 'VERTEX', 10, 4, 20, 1, 0, 'VERTEX', 10, -5, 20, 6, 0, 'SEQEND',
    0, 'CIRCLE', 10, -4, 20, 2, 40, 1, 0, 'CIRCLE', 10, 4, 20, 2, 40, 1,
    0, 'CIRCLE', 10, 0, 20, 3, 40, -1, 0, 'SPLINE', 0, 'ARC', 0, 'SPLINE',
  );
  expect(parseOutline('PLATE.DxF', '0\nARC\n' + drawing + '\n0\nARC')).toEqual({
    outline: [[0, 0], [9, 0], [0, 5]], width: 9, depth: 5,
    holes: [[1, 1, 1]], skipped: { SPLINE: 2, ARC: 1 },
  });
});

it('joins reversed LINE segments by rounded coordinates without rounding the output', () => {
  const drawing = dxf(
    0, 'LINE', 10, 0, 20, 0, 11, 5.0004, 21, 0,
    0, 'LINE', 10, 5, 20, 3, 11, 5, 21, 0,
    0, 'LINE', 10, 0, 20, 0.0001, 11, 5, 21, 3,
    0, 'LINE', 10, 7, 20, 9, 11, 30, 21, 15,
  );
  expect(parseDxfOutline(drawing)).toEqual({
    outline: [[0, 0], [5.0004, 0], [5, 3]], holes: [], width: 5.0004, depth: 3, skipped: {},
  });
});

it('pairs LWPOLYLINE coordinates by index before dropping non-finite points', () => {
  const drawing = dxf(0, 'LWPOLYLINE', 10, 0, 10, 'bad', 10, 4, 10, 0, 20, 0, 20, 99, 20, 0, 20, 2);
  expect(parseDxfOutline(drawing).outline).toEqual([[0, 0], [4, 0], [0, 2]]);
});

it.each([
  ['plate.dxf', dxf(0, 'CIRCLE', 10, 1, 20, 1), 'No closed outline or circle was found in the file.'],
  ['plate.svg', '<path d="M1 0 H3 H4"/>', 'The outline has no area.'],
  ['unknown', '<rect width="0" height="3"/>', 'No closed outline or circle was found in the file.'],
] as const)('reports the exact rejection for %s', (name, text, message) => {
  expect(() => parseOutline(name, text)).toThrow(new OutlineError(message));
  expect(() => parseOutline(name, text)).toThrow(OutlineError);
});

it('enforces the drawing limit before parsing either format', () => {
  const large = ' '.repeat(MAX_OUTLINE_BYTES + 1);
  for (const read of [parseDxfOutline, parseSvgOutline]) {
    expect(() => read(large)).toThrow(new OutlineError('The file is too large to read here.'));
  }
});
