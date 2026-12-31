/** The spindle speed field starts inside the board's own limits once they are read (first walk 2: 10000 on a 2000 board). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { createWorkspaceModel } from '../src/workspace/model.ts';
import { SpindleSection } from '../src/workspace/views/RunView.tsx';
import { snap, view } from './runMotionHarness.ts';

function field(settings: Record<string, number> | null): string | undefined {
  const model = createWorkspaceModel();
  const base = view(snap());
  model.live.value = settings === null ? base : { ...base, readout: { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'limits' }, settings, settingsUnit: 1 } };
  const html = renderToString(h(SpindleSection, { model }));
  return /<input[^>]*aria-label="Spindle speed, rpm \(commanded\)"[^>]*>/.exec(html)?.[0].match(/value="([^"]*)"/)?.[1];
}

it('starts at the top of a board range below 10000', () => {
  expect(field({ p1csl: 0, p1csh: 2000, p1wsl: 0, p1wsh: 2000 })).toBe('2000');
});

it('starts at the bottom of a board range above 10000', () => {
  expect(field({ p1csl: 12000, p1csh: 24000, p1wsl: 12000, p1wsh: 24000 })).toBe('12000');
});

it('keeps 10000 inside the range, and without limits read', () => {
  expect(field({ p1csl: 1000, p1csh: 24000, p1wsl: 1000, p1wsh: 24000 })).toBe('10000');
  expect(field(null)).toBe('10000');
});
