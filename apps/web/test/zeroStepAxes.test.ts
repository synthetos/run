/** The Zero step after a Zero on one axis at a time, and the corner fields of the Stock step. */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJob, activeJobStore, reviseJob, SEED_JOB, type Job } from '../src/workspace/jobModel.ts';
import { liveWorkZero } from '../src/workspace/liveZero.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { StockPanel } from '../src/workspace/views/stock/StockPanel.tsx';
import { plannedJob, sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import { liveModel, snap, view } from './jobFixtures.ts';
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
const zeroStep = () => drawn(() => h(PlacePanel, { job: plannedJob(activeJob.peek())!, edit: () => {}, advanced: true, travel: null }));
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
    expect(text(panel)).toContain('Jog to the blue point');
    expect(all(panel, byAttr('class', 'zero-pick'))).toHaveLength(1);
    expect(all(panel, byAttr('data-place', 'machine-zero'))).toHaveLength(0);
    expect(stepValue()).toBe('front left · top');
  }
  await setZero('y', ++at);
  const panel = zeroStep();
  expect(text(one(panel, byAttr('data-place', 'machine-zero')))).toBe('Zero set on the board. The plan uses it.');
  expect(text(panel)).not.toContain('Jog to the blue point');
  expect(all(panel, byAttr('data-place', 'set-axes'))).toHaveLength(0);
  expect(stepValue()).toBe('machine’s work zero');
});

it('says nothing about the board before a Zero in Run', () => {
  expect(all(zeroStep(), byAttr('data-place', 'set-axes'))).toHaveLength(0);
});

it('a corner typed on the Stock step is the person’s own plan again', () => {
  let job: Job = { ...SEED_JOB, placement: { ...SEED_JOB.placement, boardCorner: ['x', 'y'] } };
  const edit = (change: (j: Job) => Job) => { job = change(job); };
  const panel = drawn(() => h(StockPanel, { job, edit, advanced: true, material: null, shape: null, setup: () => {}, setStock: () => {} }));
  const x = all(one(panel, byAttr('class', 'field-grid corner-pair')), el => el.tag === 'input')[0]!;
  (x.props.onInput as (event: unknown) => void)({ currentTarget: { value: '100' } });
  (x.props.onBlur as () => void)();
  expect(job.setup.stock.position.x).toBe(100 + job.setup.stock.width / 2);
  expect(job.placement.boardCorner).toEqual(['y']);
});
