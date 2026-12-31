/** The start tick names the bit already in the spindle (C42, H74): when it does, what it says, and what Start sends. */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { parseJobCommand } from '../src/machine-worker/jobRpc.ts';
import { screenLock } from '../src/machine-worker/wakeLock.ts';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import { toolStore } from '../src/workspace/libraryStores.ts';
import type { LiveActions } from '../src/workspace/model.ts';
import { readyModel, type ReadyInput } from '../src/workspace/run/readyModel.ts';
import { RunPanel } from '../src/workspace/run/RunPanel.ts';
import { toolIn, toolInConfirm } from '../src/workspace/run/toolIn.ts';
import { toolMismatches } from '../src/workspace/toolMismatch.ts';
import { job, liveModel, snap, view, withJobTools } from './jobFixtures.ts';
import { byAttr, one, root, text, type El } from './tree.ts';

const T1 = { number: 1, name: 'T1, 3.175 mm 2-flute up-cut' };
const OFF = { ...snap().live, outputsOff: true, spe: 0, spc: 0, sps: 0, cof: 0, com: 0 };
const report = { ...job().report!, toolChanges: [2], startsSpindle: true, speeds: [12000], firstTool: { index: 1, tool: 1 } };
const facts = (extra: Partial<Parameters<typeof toolIn>[0]> = {}) => ({ report, s: snap({ live: OFF }), tools: toolStore.value.value, mismatches: [], ...extra });

it('offers the tool only when everything about it is certain', () => {
  withJobTools();
  expect(toolIn(facts())).toEqual(T1);
  const { firstTool: _none, ...without } = report;
  const other = toolMismatches([{ number: 1, diameterMm: 6, type: 'flat', line: 1, text: 'T1' }], toolStore.value.value);
  expect(other).toHaveLength(1);
  for (const extra of [{ report: null }, { report: without }, { s: null }, { s: snap() }, { s: snap({ live: { ...OFF, spe: 1 } }) }, { tools: [] }, { mismatches: other }]) {
    expect(toolIn(facts(extra))).toBeNull();
  }
});

it('sends nothing for it without the tick, the tool, the board or the file', () => {
  const s = snap();
  expect(toolInConfirm(T1, true, s, job())).toEqual({ tool: { job: 1, number: 1, epoch: 1 } });
  expect(toolInConfirm(T1, false, s, job())).toEqual({});
  expect(toolInConfirm(null, true, s, job())).toEqual({});
  expect(toolInConfirm(T1, true, null, job())).toEqual({});
  expect(toolInConfirm(T1, true, s, null)).toEqual({});
});

const READY: ReadyInput = {
  connected: true, jobsOn: true, block: null, wait: null, fileName: 'part.nc', check: { state: 'done', lines: 9, toolChanges: 1, seconds: 60 },
  zero: { state: 'differs', comparable: true }, homed: true, homedBy: 'homing', canHome: true, travel: { kind: 'fits' }, modes: null, feeds: 'Feeds: within range',
  spindle: { starts: true, speeds: '12,000 rpm' }, toolIn: T1,
};
const row = (input: ReadyInput) => readyModel(input).items.find((i) => i.id === 'tool')?.summary;

it('names it in a tick that is shown anyway, and the Tools row counts only the changes Run stops for', () => {
  expect(readyModel(READY)).toMatchObject({ tick: ['workZero', 'tool', 'spindle'], toolIn: T1 });
  expect(row(READY)).toBeUndefined();
  const changes = (toolChanges: number): ReadyInput => ({ ...READY, check: { state: 'done', lines: 9, toolChanges, seconds: 60 } });
  expect(row({ ...changes(2), toolSequence: [1, 2] })).toBe('1 tool change, T1 to T2. Run stops for it.');
  expect(row(changes(4))).toBe('3 tool changes. Run stops for each.');
});

it('adds no tick of its own: without another confirmation Run stops for the change, and the row says so', () => {
  const alone: ReadyInput = { ...READY, zero: { state: 'match', comparable: true }, spindle: { starts: false, speeds: '' } };
  expect(readyModel(alone)).toMatchObject({ tick: [], toolIn: null });
  expect(row(alone)).toBe('1 tool change. Run stops for it.');
});

it('the worker takes the confirmed tool only in its exact shape', () => {
  const start = (tool: unknown) => parseJobCommand({ op: 'start', breakpoints: [], confirm: { unhomed: false, workZero: true, spindle: true, travel: null, tool } });
  const good = { job: 1, number: 2, epoch: 3 };
  expect(start(good)).toMatchObject({ confirm: { tool: good } });
  for (const bad of [undefined, null, 1, { job: 1, number: 2 }, { ...good, more: 1 }, { ...good, number: '2' }, { ...good, number: 1.5 }, { ...good, epoch: -1 }]) expect(start(bad)).toBeNull();
});

const bytes = new TextEncoder().encode('G21 G90\nT1 M6\nM3 S12000\nG0 X0 Y0\nG1 X20 Y10 F600\nM30\n');
const { result } = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' });

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.spyOn(screenLock, 'held').mockReturnValue(true);
  const file = { projectId: null, fileId: null, name: 'part.nc', size: bytes.length, hash: result.hash };
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  currentFile.value = { name: file.name, bytes, preview: result };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  screenLock.running(false);
  currentFile.value = null;
  activeJobStore.value.value = null;
});

/** The Run step with Preact's own hooks: the tick lives and ends as on the page. */
async function runStep() {
  withJobTools();
  const board = (extra: Record<string, unknown> = {}) => snap({ missingSwitchAxes: [], boardModes: { text: 'Absolute, mm' }, live: OFF, job: job({ hash: result.hash, report }), ...extra });
  const { model, job: send } = liveModel(board());
  model.actions.value = { job: send, motion: async () => null } as unknown as LiveActions;
  const parts = { state: { status: 'ready', result, fileName: 'part.nc' } } as unknown as PreviewParts;
  const host = { childNodes: [] } as unknown as HTMLElement;
  let tree: El;
  function Probe() { tree = root(RunPanel({ model, parts })); return null; }
  const draw = () => act(() => { render(h(Probe, {}), host); });
  onTestFinished(() => act(() => { render(null, host); }));
  await draw();
  const box = () => one(tree, byAttr('data-job', 'confirm-start-box')).props;
  const click = async (action: string) => { await act(() => { (one(tree, byAttr('data-action', action)).props['onClick'] as () => void)(); }); await draw(); };
  return {
    draw, click,
    words: () => text(tree),
    ticked: () => box()['checked'],
    tick: () => act(() => { (box()['onChange'] as (e: unknown) => void)({ currentTarget: { checked: true } }); }),
    report: async (extra: Record<string, unknown>) => { model.live.value = view(board(extra)); await draw(); },
    starts: () => send.mock.calls.map(([command]) => command as { op: string; confirm?: { tool?: unknown } }).filter((c) => c.op === 'start'),
  };
}

it('shows the approved words, and Start sends the tool for this file and connection', async () => {
  const page = await runStep();
  expect(page.words()).toContain("I confirm: the board's work zero · T1, 3.175 mm 2-flute up-cut in the spindle · hands clear.");
  expect(page.words()).not.toContain('Run stops for it');
  await page.tick();
  await page.click('start-job');
  await page.click('motion-confirm');
  expect(page.starts().map((c) => c.confirm?.tool)).toEqual([{ job: 1, number: 1, epoch: 1 }]);
});

it('a tool edited after the tick, or a new connection, takes the tick off', async () => {
  const page = await runStep();
  await page.tick();
  await page.draw();
  expect(page.ticked()).toBe(true);
  await act(() => { toolStore.value.value = toolStore.value.value.map((e) => ({ ...e, tool: { ...e.tool, version: 2, name: 'Another bit' } })); });
  await page.draw();
  expect(page.ticked()).toBe(false);
  expect(page.words()).toContain('T1, Another bit in the spindle');
  await page.tick();
  await page.report({ epoch: 2 });
  expect(page.ticked()).toBe(false);
});

it('the spindle turned on after the tick: the tool goes from the words, the tick goes off, and Run stops for the change', async () => {
  const page = await runStep();
  await page.tick();
  await page.report({ live: { ...OFF, outputsOff: false, spe: 1 } });
  expect(page.ticked()).toBe(false);
  expect(page.words()).not.toContain('in the spindle');
  expect(page.words()).toContain('Run stops for it.');
});
