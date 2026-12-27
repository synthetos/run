import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { renderString, rules } from '../src/index.ts';
import { reference, V8 } from './fixtures.ts';

it.each([
  ['letter', '5203f47e436b1ce6fdd387445588a70e29700b1704c646e88a7377e3053f3fcb'],
  ['a4', '64857389f94a80705286c8a5e31e80c48f713a15e7f362349ce4cb2c963e2e2b'],
] as const)('keeps the complete TinyG %s SVG byte-for-byte stable', (paper, digest) => {
  const d = reference();
  // Stabilize the fixture's incrementing wire IDs and exercise escaping in the wire table.
  const wires = d.wires.map((w, i) => ({
    ...w, id: `wire-${i}`, ...(i === 0 ? { color: 'red & black', gauge: '12"' } : {}),
  }));
  const diagram = { ...d, wires };
  const svg = renderString(diagram, V8, rules(diagram, V8, 'tinyg-en'), { paper });
  expect(svg).toContain('red &amp; black, 12&quot;');
  expect(svg).toContain('INFO WR-VMOT-RESET');
  expect(createHash('sha256').update(svg).digest('hex')).toBe(digest);
});
