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

it('shows the shared PWM range once and suppresses incomplete or stale limits', () => {
  const model = createWorkspaceModel();
  const settings = { p1csl: 1000, p1csh: 2000, p1wsl: 1000, p1wsh: 2000 };
  const draw = (overlays: ('LOST' | 'STALE')[], limits = settings) => {
    model.live.value = { ...view(snap({ overlays })), readout: {
      dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'limits' }, settings: limits, settingsUnit: 1,
    } };
    return renderToString(h(SpindleSection, { model }));
  };
  expect(draw([])).toContain('Board limits: 1 000–2 000 rpm');
  expect(draw([], { ...settings, p1wsh: 0 })).not.toContain('Board limits');
  expect(draw(['LOST'])).not.toContain('Board limits');
  expect(draw(['STALE'])).not.toContain('Board limits');
});
