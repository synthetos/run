/** A value changed on Stock passes that step; an edit that was refused, or one on Zero, does not. */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { currentFile, executionLock } from '../src/workspace/fileBridge.ts';
import { activeJob, activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import { stockPassed } from '../src/workspace/passedSteps.ts';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { all, byAttr, one, root, text, type El } from './tree.ts';

let count = 0;
beforeEach(() => {
  // Passed steps are kept per job, so every test has its own.
  activeJobStore.value.value = { ...reviseJob(SEED_JOB, {}), id: 'pass-' + String(++count) };
});
afterEach(() => { executionLock.value = null; activeJobStore.value.value = null; currentFile.value = null; });

const passed = () => stockPassed(activeJob.peek()!);
function draw(step: 'stock' | 'zero'): El {
  let panel: El | undefined;
  renderToString(h(() => { panel = root(h(JobSetupPanel, { step, locked: false })); return null; }, null));
  return panel!;
}
function type(input: El, value: string) {
  (input.props['onInput'] as (event: unknown) => void)({ currentTarget: { value } });
  (input.props['onBlur'] as () => void)();
}
const width = () => one(one(draw('stock'), el => el.tag === 'label' && text(el) === 'Widthmm'), el => el.tag === 'input');
const corner = () => all(one(draw('stock'), byAttr('class', 'field-grid corner-pair')), el => el.tag === 'input')[0]!;
const bottom = () => one(draw('zero'), el => el.tag === 'button' && text(el) === 'Stock bottom');
const click = (button: El) => (button.props['onClick'] as () => void)();

it.each([
  ['a stock size', () => type(width(), '77'), true],
  ['a stock corner', () => type(corner(), '55'), true],
  ['the zero height', () => click(bottom()), false],
] as const)('changing %s: Stock passed is right', (_name, edit, stock) => {
  expect(passed()).toBe(false);
  edit();
  expect(passed()).toBe(stock);
});

it.each([
  ['stock size', width, (field: El) => type(field, '78')],
  ['stock corner', corner, (field: El) => type(field, '56')],
  ['zero height', bottom, click],
] as const)('a %s edit refused while a job owns the machine passes nothing', (_name, control, edit) => {
  const field = control();
  const before = activeJob.peek();
  executionLock.value = 'Running: the job owns the preview.';
  edit(field);
  expect(activeJob.peek()).toBe(before);
  expect(passed()).toBe(false);
});
