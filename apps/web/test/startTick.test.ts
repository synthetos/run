/** The start tick answers for one plan: when the board's zero changes that plan, the tick is off again. */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import { setupView } from '../src/workspace/cloud/setupSync.ts';
import { selectedMachineStore } from '../src/workspace/library.ts';
import type { LiveActions, LiveView } from '../src/workspace/model.ts';
import { RunPanel } from '../src/workspace/run/RunPanel.ts';
import { boardAxes, plannedJob, sendWithPlan } from '../src/workspace/zeroAdoption.ts';
import { job, liveModel, snap, view, zeroReads } from './jobFixtures.ts';
import { byAttr, one, root, text, type El } from './tree.ts';

const bytes = new TextEncoder().encode('G21 G90\nM3 S12000\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n');
const { result } = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' });
// The spindle always asks for the tick. The board's own zero stays the same number throughout.
const board = (extra: Record<string, unknown> = {}) => snap({ missingSwitchAxes: [], boardModes: { text: 'Absolute, mm' },
  job: job({ hash: result.hash, report: { ...job().report!, startsSpindle: true, speeds: [12000] } }), ...extra });
const adopted = { notices: { change: { kind: 'done', text: '', at: 9, workZero: { x: 10, y: 20, z: -5 } } } };

const SWITCHES = { dialectId: 'tinyg-en', phase: { kind: 'recorded', hash: 'x' }, settings: { xam: 1, xsn: 1, xsx: 0, xsv: 500, xtn: 0, xtm: 100 } };

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  const file = { projectId: null, fileId: null, name: 'part.nc', size: bytes.length, hash: result.hash };
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  currentFile.value = { name: file.name, bytes, preview: result };
});
afterEach(() => {
  vi.unstubAllGlobals();
  currentFile.value = null;
  activeJobStore.value.value = null;
});

/** The panel with Preact's own hooks, so the tick lives and ends as it does on the page. */
async function panel() {
  const { model } = liveModel(board());
  const send = async () => null;
  model.actions.value = { job: send, motion: send } as unknown as LiveActions;
  const parts = { state: { status: 'ready', result, fileName: 'part.nc' } } as unknown as PreviewParts;
  const host = { childNodes: [] } as unknown as HTMLElement;
  let tree: El;
  function Probe() {
    tree = root(RunPanel({ model, parts }));
    return null;
  }
  const draw = () => act(() => { render(h(Probe, {}), host); });
  onTestFinished(() => act(() => { render(null, host); }));
  await draw();
  const box = () => one(tree, byAttr('data-job', 'confirm-start-box')).props;
  return {
    start: () => { const { disabled, title } = one(tree, byAttr('data-action', 'start-job')).props; return { disabled, title }; },
    words: () => text(tree),
    ticked: () => box()['checked'],
    tick: () => act(() => { (box()['onChange'] as (e: unknown) => void)({ currentTarget: { checked: true } }); }),
    row: (action: string) => { const { disabled, title } = one(tree, byAttr('data-action', action)).props; return { disabled, title }; },
    report: async (extra: Record<string, unknown>) => { model.live.value = { ...view(board(extra)), readout: SWITCHES } as LiveView; await draw(); },
    setZero: () => sendWithPlan(model, send, { op: 'setZero', axes: ['x', 'y', 'z'] }),
  };
}
const held = () => boardAxes(plannedJob(activeJobStore.value.peek())!);

it('a Zero that is adopted takes the tick off', async () => {
  const page = await panel();
  await page.tick();
  await page.setZero();
  await page.report({});
  expect(page.ticked()).toBe(true);
  await page.report(adopted);
  expect(held()).toEqual(['x', 'y', 'z']);
  expect(page.ticked()).toBe(false);
});

it('Start is off with a title only while the connection is read, and the tick stays', async () => {
  const page = await panel();
  await page.setZero();
  await page.report(adopted);
  await page.tick();
  await page.report(adopted);
  const usual = page.words();
  expect(page.start()).toEqual({ disabled: undefined, title: 'Start the job' });
  await page.report({ ...adopted, connectionReads: 'setup' });
  expect(page.start()).toEqual({ disabled: true, title: 'Setting up the connection…' });
  expect(page.words()).toBe(usual);
  await page.report(adopted);
  expect(page.start()).toEqual({ disabled: undefined, title: 'Start the job' });
  expect(page.ticked()).toBe(true);
});

it('Start alone waits for the rest of the file\'s zero, and says so in its title', async () => {
  const page = await panel();
  await page.setZero();
  await page.report(adopted);
  await page.tick();
  await page.report(adopted);
  for (const [startReads, title] of [['read', 'Wait a moment.'], ['silent', 'No status from the machine. Wait for it to answer.']]) {
    await page.report({ ...adopted, connectionReads: null, startReads });
    expect(page.start()).toEqual({ disabled: true, title });
  }
  await page.report({ ...adopted, connectionReads: null, startReads: null });
  expect(page.start()).toEqual({ disabled: undefined, title: 'Start the job' });
  expect(page.ticked()).toBe(true);
});

it.each([['ready-home', 'xmin'], ['ready-machine-zero', 'none']])('%s in the list is off with a title only while the connection is read', async (action, homing) => {
  selectedMachineStore.value.value = 'm1';
  const { record } = setupView.value;
  setupView.value = { ...setupView.value, record: { homing, machineId: 'm1' } as unknown as typeof record };
  onTestFinished(() => {
    selectedMachineStore.value.value = null;
    setupView.value = { ...setupView.value, record };
  });
  const page = await panel();
  const unhomed = { base: 'IDLE_UNHOMED', missingSwitchAxes: ['x', 'y', 'z'], live: { ...snap().live, home: 0 } };
  await page.report(unhomed);
  const usual = page.words();
  expect(page.row(action)).toEqual({ disabled: undefined, title: undefined });
  for (const [connectionReads, title] of [['setup', 'Setting up the connection…'], ['read', 'Wait a moment.']]) {
    await page.report({ ...unhomed, connectionReads });
    expect(page.row(action)).toEqual({ disabled: true, title });
    expect(page.words()).toBe(usual);
  }
  await page.report(unhomed);
  expect(page.row(action)).toEqual({ disabled: undefined, title: undefined });
});

describe('a tick set after a job, before the board said where zero is', () => {
  /** The job has ended; `read`: the zero was read again. `zero` is what the board says then. */
  const ended = (read: boolean, zero = { x: 10, y: 20, z: -5 }, extra: Record<string, unknown> = {}) => ({
    ...adopted,
    job: job({ phase: 'done', hash: result.hash, report: { ...job().report!, startsSpindle: true, speeds: [12000] } }),
    values: read ? zeroReads(zero) : {},
    connectionReads: read ? null : 'read',
    ...extra,
  });
  const pageAfterJob = async (planned: boolean) => {
    const page = await panel();
    if (planned) await page.setZero();
    await page.report(adopted);
    await page.report(ended(false));
    expect(page.start()).toEqual({ disabled: true, title: 'Wait a moment.' });
    await page.tick();
    await page.report(ended(false));
    expect(page.ticked()).toBe(true);
    return page;
  };

  it('stays when the zero is the same', async () => {
    const page = await pageAfterJob(true);
    await page.report(ended(true));
    expect(page.ticked()).toBe(true);
    expect(page.start()).toEqual({ disabled: undefined, title: 'Start the job' });
  });

  it('goes when the job moved the zero', async () => {
    const page = await pageAfterJob(true);
    await page.report(ended(true, { x: 11, y: 20, z: -5 }));
    expect(page.ticked()).toBe(false);
  });

  it("goes when it did not name the board's work zero yet (C31)", async () => {
    const page = await pageAfterJob(false);
    const before = page.words();
    await page.report(ended(true));
    expect(page.words()).not.toBe(before);
    expect(page.ticked()).toBe(false);
  });

  it('goes when the connection is a new one', async () => {
    const page = await pageAfterJob(true);
    await page.report(ended(true, undefined, { epoch: 2 }));
    expect(page.ticked()).toBe(false);
  });
});

it('G55 takes the tick off', async () => {
  const page = await panel();
  await page.setZero();
  await page.report(adopted);
  await page.tick();
  await page.report(adopted);
  expect(page.ticked()).toBe(true);
  await page.report({ ...adopted, live: { ...snap().live, coor: 2 } });
  expect(held()).toEqual([]);
  expect(page.ticked()).toBe(false);
});
