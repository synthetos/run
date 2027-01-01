/** Check, the Zero map, the Stock step and the 3D view show the cut at one place on the stock, wherever the board's zero is. */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { placeLive, type LiveReport } from '../src/preview/livePlacement.ts';
import { PLANNED_FRAME, type LivePathFrame } from '../src/preview/pathFrame.ts';
import { jobScene } from '../src/preview/sceneModel.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, SEED_JOB } from '../src/workspace/jobModel.ts';
import { useLiveWorkZero } from '../src/workspace/liveZero.ts';
import { pastEdgesText } from '../src/workspace/placeMargins.ts';
import { CheckCard } from '../src/workspace/views/check/CheckCard.tsx';
import { placementCut, stockWarning } from '../src/workspace/views/placementCut.ts';
import { cutBox } from '../src/workspace/views/stock/StockPlan.tsx';
import { ZeroMap } from '../src/workspace/views/zero/ZeroMap.tsx';
import { miniHost } from './miniDom.ts';
import { all, byAttr, root, text } from './tree.ts';

const COLORS = { bed: [0, 0, 0, 1], fixture: [0, 0, 0, 1], clamp: [0, 0, 0, 1], stock: [0, 0, 0, 1] } as const;
const bytes = new TextEncoder().encode('G21 G90\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n');
const cut = { w: 20, d: 10 };
const { stock } = SEED_JOB.setup;

/** The board at machine zero, just set, with its work zero at `x`, `y`. */
const board = (x: number, y: number): LiveReport => ({ mpo: { x: 0, y: 0, z: 0 }, pos: { x: 0 - x, y: 0 - y, z: 0 }, unit: 1, home: 1, overlays: [] });

/** The cut's room on each side of the stock, as the 3D scene draws the two. */
function drawn(live: LiveReport, path: LivePathFrame) {
  const { scene } = placeLive(jobScene(SEED_JOB, COLORS, null), live, path);
  const block = scene.layers.solids.find(s => s.tag === 'stock');
  if (block?.kind !== 'box') throw new Error('no block');
  const [x, y] = scene.pathOffset;
  return { left: x - block.min[0], front: y - block.min[1], right: block.max[0] - x - cut.w, back: block.max[1] - y - cut.d };
}

beforeEach(() => {
  activeJobStore.value.value = SEED_JOB;
  currentFile.value = { name: 'work.nc', bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
});
afterEach(() => {
  vi.unstubAllGlobals();
  currentFile.value = null;
  activeJobStore.value.value = null;
});

it.each<[string, LiveReport, LivePathFrame]>([
  ['at machine zero, beside the stock', board(0, 0), PLANNED_FRAME],
  ['on the stock, away from the plan', board(90, 75), PLANNED_FRAME],
  ['under the file’s own G92', board(90, 75), { ...PLANNED_FRAME, toPath: [2, 3, 1] }],
])('the cut %s', async (_name, live, path) => {
  const host = miniHost() as unknown as Element;
  function Probe() {
    useLiveWorkZero(live, path);
    return null;
  }
  await act(() => render(h(Probe, {}), host));
  try {
    const room = drawn(live, path);
    const placement = placementCut(SEED_JOB);
    for (const side of ['left', 'front', 'right', 'back'] as const) expect(placement.margins![side]).toBeCloseTo(room[side]);

    const map = root(h(ZeroMap, { job: SEED_JOB, margins: placement.margins, compact: false, machine: false, pick: () => {} }));
    const shown = all(map, byAttr('class', 'edge')).map(edge => Number(text(edge).replace('−', '-')));
    expect(shown).toEqual([room.left, room.right, room.back, room.front]);

    const box = cutBox({ job: SEED_JOB, compact: false, stated: undefined, placement, save: () => {} })!;
    const scale = box.w / cut.w;
    expect((box.x - 8) / scale).toBeCloseTo(room.left);
    expect((8 + stock.depth * scale - box.y - box.d) / scale).toBeCloseTo(room.front);

    const past = pastEdgesText({ ...room, radius: null });
    const check = renderToString(h(CheckCard, { result: currentFile.peek()!.preview!, onView: () => {}, travel: null }));
    expect(stockWarning(SEED_JOB)).toBe(past);
    expect(check).not.toContain('Go to Zero');
  } finally {
    await act(() => render(null, host));
  }
});
