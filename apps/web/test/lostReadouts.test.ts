import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { PositionPanel, SpindleSection } from '../src/workspace/views/RunView.tsx';
import { snap, view } from './runMotionHarness.ts';

function lostModel() {
  const model = createWorkspaceModel();
  model.live.value = view(snap({
    base: 'RUNNING', overlays: ['LOST'],
    live: { ...snap().live, spe: 1, spc: 1, sps: 10000 },
  }), true, [{ axis: 'x', work: 1, machine: 2 }]);
  return model;
}

it('labels retained position readings after loss', () => {
  const html = renderToString(h(PositionPanel, { model: lostModel() }));
  expect(html).toContain('Last reported');
  expect(html).toMatch(/dro-grid[^"]* muted/);
  expect(html).toContain('1.000');
});

it('does not claim a spindle direction or speed after losing the board', () => {
  const html = renderToString(h(SpindleSection, { model: lostModel() }));
  expect(html).toContain('>Unknown</strong>');
  expect(html).not.toMatch(/spindle-mark on|rpm commanded|spindle-speed|Coolant off/);
});
