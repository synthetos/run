import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { newDraftJob } from '../src/workspace/jobModel.ts';
import { EMPTY_SETUP } from '../src/projects/store.ts';
import { SetupFacts } from '../src/projects/stockDrawing.tsx';

const stock = newDraftJob({ now: () => new Date('2026-12-30'), newId: () => 'job' }).setup.stock;
const setup = { ...EMPTY_SETUP, stock: { id: 'old', name: 'Block 11 × 22 × 33 mm' } };
const show = (stockSnapshot?: typeof stock) => renderToString(h(SetupFacts, {
  setup: { ...setup, ...(stockSnapshot ? { stockSnapshot } : {}) }, choose: () => {},
}));

it('never takes geometry from an old stock label', () => {
  expect(show()).toContain(setup.stock.name);
  expect(show()).not.toContain('<svg');
});
it.each(['block', 'sheet'] as const)('draws a %s to its recorded dimensions', shape => {
  const html = show({ ...stock, shape, width: 180, depth: 120, thickness: 6.35 });
  expect(html).toContain('width="180" height="120"');
  expect(html).toContain('180 mm');
  expect(html).toContain('120 mm');
  expect(html).toContain('6.35 mm thick');
  expect(html).not.toContain(setup.stock.name);
});
it('draws round stock with the recorded diameter', () => {
  const html = show({ ...stock, shape: 'round', diameter: 62 });
  expect(html).toContain('<circle');
  expect(html).toContain('⌀62 mm');
});
it('summarises the first tool and the remaining count', () => {
  const html = renderToString(h(SetupFacts, { setup: { ...setup, tools: [
    { id: 'one', name: 'End mill', number: 7 }, { id: 'two', name: 'Drill' },
  ] }, choose: () => {} }));
  expect(html).toContain('T7 End mill +1');
  expect(html).not.toContain('Drill');
});
