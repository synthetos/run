/** The board's zero as the page keeps it: where the cut goes under the file's own G92, and nothing once unmounted. */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import type { LiveReport } from '../src/preview/livePlacement.ts';
import { PLANNED_FRAME, type LivePathFrame } from '../src/preview/pathFrame.ts';
import { liveCutZero, liveWorkZero, useLiveWorkZero } from '../src/workspace/liveZero.ts';
import { miniHost } from './miniDom.ts';

const live: LiveReport = { mpo: { x: 30, y: 20, z: -5 }, pos: { x: 0, y: 0, z: 0 }, unit: 1, home: 1, overlays: [] };

function Probe({ path }: { readonly path: LivePathFrame }) {
  useLiveWorkZero(live, path);
  return null;
}

function mount() {
  const host = miniHost() as unknown as Element;
  const draw = (path: LivePathFrame) => act(() => render(h(Probe, { path }), host));
  return { draw, unmount: () => act(() => render(null, host)) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  liveWorkZero.value = null;
});

it('takes the G92 of the running file off the cut zero, not off the work zero', async () => {
  const page = mount();
  await page.draw(PLANNED_FRAME);
  expect(liveCutZero.value).toEqual({ x: 30, y: 20, z: -5 });
  await page.draw({ ...PLANNED_FRAME, toPath: [2, 3, 1] });
  expect(liveWorkZero.value).toEqual({ x: 30, y: 20, z: -5 });
  expect(liveCutZero.value).toEqual({ x: 28, y: 17, z: -6 });
  await page.draw(PLANNED_FRAME);
  expect(liveCutZero.value).toEqual({ x: 30, y: 20, z: -5 });
  await page.unmount();
});

it('forgets the board’s zero when the view goes away', async () => {
  const page = mount();
  await page.draw(PLANNED_FRAME);
  expect(liveWorkZero.value).not.toBeNull();
  await page.unmount();
  expect(liveWorkZero.value).toBeNull();
  expect(liveCutZero.value).toBeNull();
});
