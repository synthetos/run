import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it, vi } from 'vitest';
import { SceneView, ViewButtons } from '../src/preview/SceneView.tsx';
import { jobScene } from '../src/preview/sceneModel.ts';
import { ToolLabel, ToolNote } from '../src/preview/ToolKey.tsx';
import { ToolLegend } from '../src/preview/ToolLegend.tsx';
import { SEED_JOB, placementOffset, withDatum, withOffset } from '../src/workspace/jobModel.ts';
import { PlaceOffset, ZeroDepth } from '../src/workspace/views/PlaceOffset.tsx';
import { byAttr, one, root, text } from './tree.ts';

it('edits zero depth without moving X or Y and ignores invalid depths', () => {
  const base = withOffset(SEED_JOB, { x: 2, y: -1, z: 0 });
  let job = withDatum(base, { ...base.placement.datum, height: 'bottom' });
  const edit = vi.fn((change: (j: typeof job) => typeof job) => { job = change(job); });
  const input = one(root(PlaceOffset({ job, edit })), byAttr('aria-label', 'Zero height above the stock bottom'));
  const change = input.props['onChange'] as (event: unknown) => void;
  for (const value of ['', '10001', '-10001']) change({ currentTarget: { value } });
  expect(edit).not.toHaveBeenCalled();
  change({ currentTarget: { value: '1.5' } });
  expect(placementOffset(job)).toEqual({ x: 2, y: -1, z: 1.5 });
  const top = withDatum(job, { ...job.placement.datum, height: 'top' });
  expect(text(root(ZeroDepth({ job: top, edit })))).toContain('below the stock top');
});

it('mounts a canvas only in the visible scene and keeps camera and fit actions separate', () => {
  const gray = [0.5, 0.5, 0.5, 1] as const;
  const scene = jobScene(SEED_JOB, { bed: gray, fixture: gray, clamp: gray, stock: gray }, null);
  const render = (active: boolean) => renderToString(h(SceneView, { scene, preview: null, active }));
  expect(render(false)).not.toContain('<canvas');
  expect(render(true)).toContain('<canvas');
  const onView = vi.fn();
  const onFit = vi.fn();
  const controls = root(ViewButtons({ current: 'iso', onView, onFit }));
  const button = (key: string) => one(controls, byAttr('data-preview', key)).props;
  expect(button('view-iso')['aria-pressed']).toBe('true');
  (button('view-top')['onClick'] as () => void)();
  expect(onView).toHaveBeenCalledWith('top');
  expect(onFit).not.toHaveBeenCalled();
  (button('fit')['onClick'] as () => void)();
  expect(onFit).toHaveBeenCalledOnce();
});

it('hides single-tool legends and toggles focus by palette slot, not tool number', () => {
  const entries = [{ number: 7, known: true, slot: 1, label: 'T7' }, { number: null, known: false, slot: 0, label: 'Unknown' }];
  const onFocus = vi.fn();
  const props = { entries, palette: [], focus: null, onFocus };
  expect(ToolLegend({ ...props, entries: entries.slice(0, 1) })).toBeNull();
  for (const focus of [null, 1]) {
    const legend = root(ToolLegend({ ...props, focus }));
    const button = one(legend, byAttr('data-tool-number', '7'));
    expect(button.props['aria-pressed']).toBe(String(focus === 1));
    (button.props['onClick'] as () => void)();
  }
  expect(onFocus.mock.calls).toEqual([[1], [null]]);
});

it('offers the missing tool number only when adding a tool is available', () => {
  const tool = { number: 23, missing: 23, name: null, note: 'Missing tool', shape: null };
  const onAddTool = vi.fn();
  expect(text(root(ToolLabel({ tool })))).toBe('T23');
  expect(text(root(ToolNote({ tool })))).toBe('Missing tool');
  const add = one(root(ToolNote({ tool, onAddTool })), byAttr('data-action', 'add-tool-number'));
  (add.props['onClick'] as () => void)();
  expect(onAddTool).toHaveBeenCalledWith(23);
  expect(ToolNote({ tool: { ...tool, note: null }, onAddTool })).toBeNull();
});
