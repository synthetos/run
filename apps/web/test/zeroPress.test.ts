/** The Zero card names the button by its picture and says when zero is set (first walk 2, findings 7 and 11). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { Icon } from '../src/workspace/icons.ts';
import { activeJob, activeJobStore, reviseJob, SEED_JOB, withDatum, withSetup, type Job } from '../src/workspace/jobModel.ts';
import type { Margins } from '../src/workspace/placeMargins.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { ZeroMap } from '../src/workspace/views/zero/ZeroMap.tsx';
import { plannedJob, sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import { liveModel, snap, view } from './jobFixtures.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const point = { x: 3, y: 4, z: 5 };
const file = { projectId: null, fileId: null, name: 'work.nc', size: 10, hash: 'a'.repeat(64) };
const SET = 'Work zero set here. X 0.000 · Y 0.000 · Z 0.000';
type Axis = keyof typeof point;

/** A board that was never homed: the walk's board, where nothing can be compared with the plan. */
const unhomed = (extra: Record<string, unknown> = {}) => snap({ base: 'IDLE_UNHOMED', missingSwitchAxes: ['x', 'y'], live: { stat: 1, hold: 0, vel: 0, qr: 32, home: 0, pos: { x: 0, y: 0, z: 0 }, mpo: point }, ...extra });
function shown(s: ReturnType<typeof snap>, work: Partial<Record<Axis, number>> = { x: 0, y: 0, z: 0 }) {
  const v = view(s);
  const axes = (['x', 'y', 'z'] as const).map(axis => ({ axis, work: work[axis] ?? null, machine: null, homed: null }));
  return { ...v, message: { ...v.message!, dro: { axes } } } as unknown as typeof v;
}
let set: Partial<Record<Axis, number>> = {};
const done = (at: number) => ({
  notices: { adviseEstop: false, change: { kind: 'done', at, text: 'Work zero set.', workZero: point }, workZeros: { 1: set } },
  values: { coor: { value: 1, status: 0, at }, ofs: { value: point, status: 0, at }, g54: { value: point, status: 0, at }, g92: { value: { x: 0, y: 0, z: 0 }, status: 0, at } },
});

let model: ReturnType<typeof liveModel>['model'];
let at = 0;
async function press(...axes: Axis[]) {
  await sendWithPlan(model, async () => null, { op: 'setZero', axes });
  set = { ...set, ...Object.fromEntries(axes.map(axis => [axis, point[axis]])) };
  model.live.value = shown(unhomed(done(++at)));
}
function card(): El {
  let el: El | undefined;
  renderToString(h(() => { el = root(h(PlacePanel, { job: plannedJob(activeJob.peek())!, edit: () => {}, advanced: true, travel: null })); return null; }, null));
  return el!;
}
const act = () => text(one(card(), el => String(el.props['class']).startsWith('zero-act')));
function step() {
  const { name, preview } = currentFile.peek()!;
  return stepValues({ state: { status: 'ready', fileName: name, result: preview } } as never, model, 'file').steps.find(s => s.id === 'zero')!.state;
}

beforeEach(() => {
  at = 0;
  set = {};
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  const bytes = new TextEncoder().encode('G21 G90\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n');
  currentFile.value = { name: file.name, bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
  model = liveModel(unhomed()).model;
  model.live.value = shown(unhomed());
});
afterEach(() => { currentFile.value = null; activeJobStore.value.value = null; });

it('shows the button itself in the sentence', () => {
  const key = one(card(), byAttr('class', 'zero-key'));
  expect(key.props).toMatchObject({ role: 'img', 'aria-label': 'Zero' });
  expect(one(key, el => el.tag === 'path').props['d']).toBe(one(root(Icon('zeroHere')), el => el.tag === 'path').props['d']);
  expect(act()).toBe('Jog the tool to the blue point on your real stock, then press  on the XYZ row in Position.');
});

it('says zero is set and ticks the step, on a board that was never homed', async () => {
  expect(step()).not.toBe('done');
  await press('x', 'y', 'z');
  expect(act()).toBe(SET);
  expect(step()).toBe('done');
  // Jogging away does not unset it, but the tool is no longer there.
  model.live.value = shown(unhomed(done(at)), { x: 12, y: 0, z: 5 });
  expect(act()).toBe('Zero set on the board.');
  expect(step()).toBe('done');
});

it('waits for all three axes, one press at a time', async () => {
  await press('z');
  expect(step()).not.toBe('done');
  await press('x');
  expect(act()).toContain('Jog the tool');
  await press('y');
  expect(act()).toBe(SET);
  expect(step()).toBe('done');
});

it.each<[string, () => void]>([
  ['the board has not read it back', () => { model.live.value = shown(unhomed({ notices: { adviseEstop: false, change: { kind: 'pending', at: 90, text: '' } } })); }],
  ['a homing moved the machine’s frame', () => { model.live.value = shown(unhomed({ notices: { adviseEstop: false, change: { kind: 'done', at: 91, text: 'Homed Z.' } } })); }],
  ['the position is lost', () => { model.live.value = shown(unhomed({ ...done(at), overlays: ['LOST'] })); }],
  ['it is another connection', () => { model.live.value = shown(unhomed({ ...done(at), epoch: 2 })); }],
  ['another file is open', () => { currentFile.value = { ...currentFile.peek()!, bytes: new Uint8Array(3) }; }],
  ['the person picks another point', () => { activeJobStore.value.value = withDatum(activeJob.peek()!, { ...activeJob.peek()!.placement.datum, corner: 'back-right' }); }],
])('does not say so once %s', async (_why, change) => {
  await press('x', 'y', 'z');
  change();
  expect(act()).toContain('Jog the tool');
  expect(step()).not.toBe('done');
});

const stock = (width: number, depth: number): Job => withSetup(SEED_JOB, { stock: { ...SEED_JOB.setup.stock, width, depth } });
const margins = { left: 0, right: 12, front: 0, back: 12, radius: 1 } as unknown as Margins;
const map = (width: number, depth: number, compact = false) => root(h(ZeroMap, { job: stock(width, depth), margins, compact, machine: false, pick: () => {} }));
const n = (el: El, key: string) => Number(el.props[key]);

it.each([[20, 20, false], [20, 20, true], [12, 30, false], [150, 15, true], [150, 15, false]])('keeps every label outside %s × %s mm stock (compact %s)', (width, depth, compact) => {
  const el = map(width, depth, compact);
  const blank = one(el, byAttr('class', 'blank'));
  const [left, right, top, bottom] = [n(blank, 'x'), n(blank, 'x') + n(blank, 'width'), n(blank, 'y'), n(blank, 'y') + n(blank, 'height')];
  expect(Math.max(right - left, bottom - top)).toBeGreaterThanOrEqual(120);
  const words = all(el, t => t.tag === 'text' && n(t, 'x') > 0);
  expect(words.map(text).sort()).toEqual(['0.0', '12.0', 'Back 12.0', 'Front 0.0']);
  for (const t of words) {
    const x = n(t, 'x'), y = n(t, 'y');
    // A line of text is 12 px above its baseline and 4 px below.
    expect(x < left || x > right || y + 4 <= top || y - 12 >= bottom, text(t) + ' at ' + x + ',' + y).toBe(true);
    expect(y).toBeLessThanOrEqual(compact ? 184 : 204);
  }
});

it('leaves the picture of ordinary stock as it was', () => {
  const blank = one(map(200, 140), byAttr('class', 'blank'));
  expect([n(blank, 'x'), n(blank, 'y'), n(blank, 'width')]).toEqual([50, 34, 200]);
  expect(all(map(200, 140), byAttr('class', 'edge')).map(text)).toEqual(['0.0', '12.0', '12.0', '0.0']);
});
