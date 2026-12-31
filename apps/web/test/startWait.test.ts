/** Start pressed while the screen lock is still being asked for waits for the answer, and only for that. */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { screenLock, WAKE_REFUSAL } from '../src/machine-worker/wakeLock.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import * as plans from '../src/workspace/jobUi.ts';
import { jobStep, jobViewShown } from '../src/workspace/jobWorkflow.ts';
import type { LiveActions, WorkspaceModel } from '../src/workspace/model.ts';
import { RunPanel } from '../src/workspace/run/RunPanel.ts';
import { job, liveModel, snap, view } from './jobFixtures.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const bytes = new TextEncoder().encode('G21 G90\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n');
const { result } = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' });
const zero = { x: 10, y: 20, z: -5 };

let page: EventTarget & { hidden: boolean };
let answers: { grant: () => void; deny: () => void }[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  page = Object.assign(new EventTarget(), { hidden: false });
  answers = [];
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', page);
  vi.stubGlobal('navigator', { wakeLock: { request: () => new Promise((resolve, reject) => {
    answers.push({
      grant: () => resolve(Object.assign(new EventTarget(), { released: false, release: async () => {} })),
      deny: () => reject(new Error('denied')),
    });
  }) } });
  vi.spyOn(plans, 'loadPlan').mockReturnValue(zero);
  const file = { projectId: null, fileId: null, name: 'part.nc', size: bytes.length, hash: result.hash };
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  currentFile.value = { name: file.name, bytes, preview: result };
  jobStep.value = 'run';
  jobViewShown.value = true;
});
afterEach(() => {
  screenLock.running(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  currentFile.value = null;
  activeJobStore.value.value = null;
  jobStep.value = 'file';
  jobViewShown.value = true;
});

function board(extra: Record<string, unknown> = {}, stops = 4) {
  const v = view(snap({ missingSwitchAxes: [], boardModes: { text: 'Absolute, mm' }, job: job({ hash: result.hash }), ...extra }));
  return { ...v, message: { ...v.message!, stops } };
}

interface Page { readonly model: WorkspaceModel; readonly draw: () => Promise<void> }

/** The Run step with Preact's own hooks and the real screen lock, whose request has no answer yet. */
async function runStep() {
  const { model, job: send } = liveModel(snap());
  model.live.value = board();
  model.actions.value = { job: send, motion: async () => null } as unknown as LiveActions;
  const parts = { state: { status: 'ready', result, fileName: 'part.nc' } } as unknown as PreviewParts;
  const host = { childNodes: [] } as unknown as HTMLElement;
  let tree: El;
  function Probe() { tree = root(RunPanel({ model, parts })); return null; }
  const draw = () => act(() => { render(h(Probe, {}), host); });
  onTestFinished(() => act(() => { render(null, host); }));
  await draw();
  expect(answers).toHaveLength(1);
  const start = () => one(tree, byAttr('data-action', 'start-job')).props;
  return {
    model, draw, start,
    press: async () => { await act(() => { (start()['onClick'] as () => void)(); }); await draw(); },
    answer: async (how: 'grant' | 'deny') => { await act(async () => { answers[0]![how](); for (let i = 0; i < 9; i++) await Promise.resolve(); }); await draw(); },
    later: async (ms: number) => { await act(() => { vi.advanceTimersByTime(ms); }); await draw(); },
    refused: () => all(tree, byAttr('data-action', 'refused-ok')).length > 0 && text(tree).includes(WAKE_REFUSAL),
    starts: () => send.mock.calls.map(([command]) => command as { op: string; stops?: number }).filter(c => c.op === 'start'),
  };
}

it('starts once when the lock is granted, however often Start was pressed', async () => {
  const run = await runStep();
  const pressed = run.start()['onClick'] as () => void;
  await act(() => { pressed(); pressed(); });
  await run.draw();
  expect(run.starts()).toEqual([]);
  expect(run.start()['disabled']).toBe(true);
  expect(run.refused()).toBe(false);
  await run.answer('grant');
  expect(run.starts()).toEqual([{ op: 'start', breakpoints: [], confirm: { unhomed: true, workZero: true, spindle: true, travel: null }, stops: 4 }]);
  await run.later(5000);
  expect(run.starts()).toHaveLength(1);
});

it('gives the usual refusal when the lock is denied', async () => {
  const run = await runStep();
  await run.press();
  await run.answer('deny');
  expect(run.starts()).toEqual([]);
  expect(run.refused()).toBe(true);
});

it('gives the usual refusal after 2 s without an answer, and a late grant starts nothing', async () => {
  const run = await runStep();
  await run.press();
  await run.later(1999);
  expect(run.refused()).toBe(false);
  await run.later(1);
  expect(run.refused()).toBe(true);
  await run.answer('grant');
  expect(run.starts()).toEqual([]);
});

const report = (extra: Record<string, unknown>, stops?: number) => async (p: Page) => { p.model.live.value = board(extra, stops); await p.draw(); };
it.each<[string, (p: Page) => Promise<void>, ((p: Page) => Promise<void>)?]>([
  ['Stop job or Pause, here or in another tab', report({}, 5)],
  ['a lost connection', report({ overlays: ['LOST'] }), report({})],
  ['another connection', report({ epoch: 2 })],
  ['another job', report({ job: job({ hash: result.hash, id: 2 }) })],
  ['an alarm', report({ base: 'ALARM' }), report({})],
  ['another work zero on the board', report({ values: { ofs: { value: { x: 11, y: 20, z: -5 }, status: 0, at: 1 } } })],
  ['a read of the board that is still running', report({ connectionReads: 'read' })],
  ['a read of the board that has ended', report({ connectionReads: 'setup' }), report({})],
  ['a hidden page', async () => { page.hidden = true; page.dispatchEvent(new Event('visibilitychange')); }, async () => { page.hidden = false; }],
  ['a hidden page whose event has not come yet', async () => { page.hidden = true; }],
  ['a new travel finding', report({ job: job({ hash: result.hash, report: { ...job().report!, travel: { confirm: { kind: 'outside', text: 'X exceeds travel', line: 2 } } } as never }) })],
  ['another step', async p => { jobStep.value = 'zero'; await p.draw(); }, async p => { jobStep.value = 'run'; await p.draw(); }],
  ['another view', async p => { jobViewShown.value = false; await p.draw(); }, async p => { jobViewShown.value = true; await p.draw(); }],
])('%s during the wait cancels the start', async (_name, change, back) => {
  const run = await runStep();
  await run.press();
  await act(() => change(run));
  if (back) await act(() => back(run));
  await run.answer('grant');
  await run.later(5000);
  expect(run.starts()).toEqual([]);
  expect(run.refused()).toBe(false);
  expect(run.model.jobStarting.value).toBe(false);
});
