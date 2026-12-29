import { expect, it } from 'vitest';
import { jobHarness, runUntil, writes } from './jobHarness.ts';

it.each([[1000, 0.4, 2.5], [5000, 2, 12.5], [25, 0.01, 0.0625], [1, 0.001, 0.0025]] as const)('shortens only the initial hold piece at F%i', async (feed, first, later) => {
  const h = await jobHarness();
  const pieces = () => writes(h).filter(line => line.includes('G91 G1 X'));
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, feed, distanceMm: null }).allowed).toBe(true);
  await runUntil(h, () => pieces().length >= 2, 450);
  expect(pieces().slice(0, 2)).toEqual([`G21 G91 G1 X${first} F${feed}`, `G21 G91 G1 X${later} F${feed}`]);
});

it('releasing after the first piece before the next poll feeds no successor', async () => {
  const h = await jobHarness();
  expect(h.session.request({ intent: 'jog', axes: { y: -1 }, feed: 1000, distanceMm: null }).allowed).toBe(true);
  for (let i = 0; i < 200 && !writes(h).some(line => line.includes('G91 G1 Y')); i++) await h.run(1);
  h.session.request({ intent: 'feedhold', release: true });
  await h.run(1200);
  expect(writes(h).filter(line => line.includes('G91 G1 Y'))).toEqual(['G21 G91 G1 Y-0.4 F1000']);
  expect(writes(h)).toContain('!');
});
