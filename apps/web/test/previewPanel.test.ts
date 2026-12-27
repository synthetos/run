import { signal } from '@preact/signals';
import { h, Fragment } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { PreviewPanel, type PreviewPanelProps, type PreviewParts } from '../src/preview/PreviewPanel.tsx';
import { Preview3D } from '../src/preview/Preview3D.tsx';
import { jobScene } from '../src/preview/sceneModel.ts';
import { newDraftJob } from '../src/workspace/jobModel.ts';
import { rootUntil } from './tree.ts';

function parts(props: Omit<PreviewPanelProps, 'spawn' | 'layout'>): PreviewParts {
  const captured: PreviewParts[] = [];
  renderToString(h(PreviewPanel, {
    ...props,
    spawn: null,
    layout: (value) => { captured.push(value); return null; },
  }));
  if (!captured[0]) throw new Error('Preview layout was not called');
  return captured[0];
}

it('keeps the live readout separate from the tool drawn relative to the scene origin', () => {
  const job = newDraftJob({ now: () => new Date('2026-11-03T09:00:00Z'), newId: () => 'job' });
  const gray = [0.5, 0.5, 0.5, 1] as const;
  const draft = jobScene(job, { bed: gray, fixture: gray, clamp: gray, stock: gray }, null);
  const scene = { ...draft, pathOffset: [4, 7, 11] as const };
  const marker = signal({ x: 42, y: 0, z: -2, ageMs: 110, lag: 'fresh' as const });
  const panel = parts({ scene, marker, tool: [14, 5, 20], spin: -1 });
  expect(panel.toolInPath).toEqual([10, -2, 9]);
  expect(panel.live).toBe(marker.value);
  expect(panel.spin).toBe(-1);
  expect(renderToString(h(Fragment, null, panel.slots.marker))).toContain('Tool at X 42.000 Y 0.000 Z −2.000 · live');
  const drawing = rootUntil(panel.slots.drawing, [Preview3D]);
  expect(drawing.props['toolMarker']).toEqual([10, -2, 9]);
  expect(drawing.props['wcsOrigin']).toEqual(scene.zero);
  expect(drawing.props['toolSpin']).toBe(-1);
  expect(drawing.props['segments']).toBeNull();
});

it('with no file or scene keeps an empty layout and suppresses spin without a tool', () => {
  const panel = parts({ spin: 1 });
  expect(panel.slots).toEqual({});
  expect(panel.spin).toBe(0);
  expect(panel.planner).toBeNull();
  expect(panel.markerPreview).toBe(false);
  expect(panel.actions.onFile).toBeTypeOf('function');
});
