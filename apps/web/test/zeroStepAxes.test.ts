/** The Zero step after a Zero on one axis at a time, and the corner fields of the Stock step. */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { stockCorner } from '../src/workspace/cornerPosition.ts';
import { activeJob, activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import { liveWorkZero } from '../src/workspace/liveZero.ts';
import { CheckCard } from '../src/workspace/views/check/CheckCard.tsx';
import { stockWarning } from '../src/workspace/views/placementCut.ts';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { plannedJob, sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import { liveModel, snap, view, zeroReads } from './jobFixtures.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const file = { projectId: null, fileId: null, name: 'work.nc', size: 10, hash: 'a'.repeat(64) };
const point = { x: 3, y: 4, z: 5 };

async function setZero(axis: keyof typeof point, at: number) {
  const { model } = liveModel(snap({ missingSwitchAxes: [] }));
  await sendWithPlan(model, async () => null, { op: 'setZero', axes: [axis] });
  model.live.value = view(snap({ missingSwitchAxes: [], notices: { change: { kind: 'done', at, workZero: point } } }));
}

function drawn(node: () => Parameters<typeof root>[0]): El {
  const panels: El[] = [];
  renderToString(h(() => { panels.push(root(node())); return null; }, null));
  return panels[0]!;
}
const zeroStep = (advanced = true, tooHigh = false) => drawn(() => h(PlacePanel, { job: plannedJob(activeJob.peek())!, edit: () => {}, advanced, travel: null, tooHigh }));
const simpleZeroStep = () => zeroStep(false);
const stepValue = () => stepValues({ state: { status: 'idle', fileName: null } } as unknown as Parameters<typeof stepValues>[0], null, 'zero')
  .steps.find(step => step.id === 'zero')!.value;

beforeEach(() => {
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  const bytes = new TextEncoder().encode('G21 G90\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n');
  currentFile.value = { name: file.name, bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
  liveWorkZero.value = point;
});
afterEach(() => {
  currentFile.value = null;
  activeJobStore.value.value = null;
  liveWorkZero.value = null;
});

it('keeps the stock point in view until X, Y and Z are all set', async () => {
  const steps = [['z', 'Set on the board: Z.'], ['x', 'Set on the board: X and Z.']] as const;
  let at = 20;
  for (const [axis, words] of steps) {
    await setZero(axis, ++at);
    const panel = zeroStep();
    expect(text(one(panel, byAttr('data-place', 'set-axes')))).toBe(words);
    expect(text(panel)).toContain('Jog the tool to the blue point');
    expect(text(panel)).toContain('then press  on the XYZ row in Position.');
    expect(all(panel, byAttr('class', 'zero-pick'))).toHaveLength(1);
    expect(all(panel, byAttr('data-place', 'machine-zero'))).toHaveLength(0);
    expect(stepValue()).toBe('front left · top');
  }
  await setZero('y', ++at);
  const panel = zeroStep();
  expect(text(one(panel, byAttr('data-place', 'machine-zero')))).toBe('Zero set on the board. The plan uses it.');
  expect(text(one(zeroStep(true, true), byAttr('data-place', 'machine-zero')))).toBe('Z zero is too high. Lower the tool to the stock and set Z again.');
  expect(text(panel)).not.toContain('the blue point');
  expect(all(panel, byAttr('data-place', 'set-axes'))).toHaveLength(0);
  expect(all(simpleZeroStep(), byAttr('data-place', 'file-zero'))).toHaveLength(0);
  expect(stepValue()).toBe('machine’s work zero');
});

it('gives Zero its tick once X, Y and Z are all set', async () => {
  const { model } = liveModel(snap({ missingSwitchAxes: [], values: zeroReads(point) }));
  const { name, preview } = currentFile.peek()!;
  const state = () => stepValues({ state: { status: 'ready', fileName: name, result: preview } } as unknown as Parameters<typeof stepValues>[0], model, 'file')
    .steps.find(step => step.id === 'zero')!.state;
  let at = 60;
  for (const axis of ['z', 'x', 'y'] as const) {
    expect(state(), axis).not.toBe('done');
    await setZero(axis, ++at);
  }
  expect(state()).toBe('done');
});

it('says nothing about the board before a Zero in Run', () => {
  expect(text(one(simpleZeroStep(), byAttr('data-place', 'file-zero')))).toContain("Run's guess from the cuts");
  expect(all(zeroStep(), byAttr('data-place', 'set-axes'))).toHaveLength(0);
});

const stockStep = () => drawn(() => h(JobSetupPanel, { step: 'stock', locked: false }));
const cornerInputs = () => all(one(stockStep(), byAttr('class', 'field-grid corner-pair')), el => el.tag === 'input');
function type(input: El, value: string) {
  (input.props.onInput as (event: unknown) => void)({ currentTarget: { value } });
  (input.props.onBlur as () => void)();
}

it('the Stock step shows the board’s corner, and a typed one wins on its axis', async () => {
  await setZero('x', 31);
  await setZero('y', 32);
  const typed = stockCorner(activeJob.peek()!.setup.stock);
  const shown = stockCorner(plannedJob(activeJob.peek())!.setup.stock);
  expect(shown).not.toEqual(typed);
  expect(cornerInputs().map(input => Number(input.props.value))).toEqual([shown.x, shown.y]);
  type(cornerInputs()[0]!, '100');
  expect(stockCorner(activeJob.peek()!.setup.stock)).toEqual({ x: 100, y: typed.y });
  expect(cornerInputs().map(input => Number(input.props.value))).toEqual([100, shown.y]);
});

it('a size typed on the Stock step never saves the board’s corner', async () => {
  await setZero('x', 41);
  await setZero('y', 42);
  const typed = stockCorner(activeJob.peek()!.setup.stock);
  const width = one(stockStep(), el => el.tag === 'label' && text(el) === 'Widthmm');
  type(one(width, el => el.tag === 'input'), '77');
  expect(activeJob.peek()!.setup.stock.width).toBe(77);
  expect(stockCorner(activeJob.peek()!.setup.stock)).toEqual(typed);
});

it('only Zero flags a cut past the stock and follows the adopted board zero', async () => {
  const open = currentFile.peek()!;
  const checks = () => renderToString(h(CheckCard, { result: open.preview!, onView: () => {}, travel: null }));
  // The board cuts at `point`, away from the typed corner.
  const steps = () => stepValues({ state: { status: 'ready', fileName: open.name, result: open.preview } } as never, null, 'file').steps;
  expect(steps()[2]).toMatchObject({ value: 'Cut past the edge', state: 'needs' });
  expect(steps()[3]?.value).not.toBe('Review findings');
  expect(checks()).not.toContain('The cut goes');
  expect(checks()).not.toContain('Go to Zero');
  await setZero('x', 51);
  await setZero('y', 52);
  expect(checks()).not.toContain('Go to Zero');
  expect(steps()[2]?.value).not.toBe('Cut past the edge');
  expect(stockWarning(activeJob.peek())).not.toBeNull();
});
