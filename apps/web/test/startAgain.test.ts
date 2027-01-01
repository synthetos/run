/** A check at Start that finds another travel (SR-1): the question is asked again with it, and only a press starts. */
import { h, render } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { screenLock } from '../src/machine-worker/wakeLock.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, reviseJob, SEED_JOB } from '../src/workspace/jobModel.ts';
import * as plans from '../src/workspace/jobUi.ts';
import { jobStep, jobViewShown } from '../src/workspace/jobWorkflow.ts';
import type { LiveActions } from '../src/workspace/model.ts';
import { RunPanel } from '../src/workspace/run/RunPanel.ts';
import { JobStatus } from '../src/workspace/views/JobStatusCard.ts';
import { job, liveModel, snap, view, withJobTools } from './jobFixtures.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const bytes = new TextEncoder().encode('G21 G90\nM3 S12000\nG1 Y10 F600\nM30\n');
const { result } = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' });

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.spyOn(screenLock, 'held').mockReturnValue(true);
  vi.spyOn(plans, 'loadPlan').mockReturnValue({ x: 10, y: 20, z: -5 });
  const file = { projectId: null, fileId: null, name: 'part.nc', size: bytes.length, hash: result.hash };
  activeJobStore.value.value = reviseJob(SEED_JOB, { file });
  currentFile.value = { name: file.name, bytes, preview: result };
  jobStep.value = 'run';
  jobViewShown.value = true;
});
afterEach(() => {
  screenLock.running(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  currentFile.value = null;
  activeJobStore.value.value = null;
  jobStep.value = 'file';
});

/** A move of X past 0, as the check words it. */
const past = (reach: number) => ({ kind: 'outside', line: 3, text: `line 3: X would reach machine ${reach} mm`,
  past: { axis: 'X', reach, limit: 0, unit: 'mm', more: 0 } });

const report = (reach: number | null) => ({ ...job().report!, startsSpindle: true, speeds: [12000],
  travel: { block: null, confirm: reach === null ? null : past(reach) } });
const loaded = (reach: number | null) => job({ hash: result.hash, report: report(reach) as never });
const failed = (reach: number | null, message = 'The job did not start.', startedAt = 5) =>
  ({ ...loaded(reach), phase: 'failed' as const, startedAt, endedAt: startedAt + 1, message });

async function runStep(reach: number | null) {
  const { model, job: send } = liveModel(snap());
  model.actions.value = { job: send, motion: async () => null } as unknown as LiveActions;
  const parts = { state: { status: 'ready', result, fileName: 'part.nc' } } as unknown as PreviewParts;
  const host = { childNodes: [] } as unknown as HTMLElement;
  let tree: El;
  // A job that has ended shows its receipt, as on the page: the panel draws only the open question.
  const ended = () => model.live.value.message?.snapshot.job?.phase === 'failed';
  function Probe() { tree = root(h('div', null, RunPanel({ model, parts, receipt: ended() }))); return null; }
  const draw = () => act(() => { render(h(Probe, {}), host); });
  onTestFinished(() => act(() => { render(null, host); }));
  const board = async (j: ReturnType<typeof job>, extra: Record<string, unknown> = {}) => {
    model.live.value = view(snap({ missingSwitchAxes: ['x'], boardModes: { text: 'Absolute, mm' }, job: j, ...extra }));
    await draw();
    await draw();
  };
  await board(loaded(reach));
  const button = (action: string) => all(tree, byAttr('data-action', action))[0];
  const box = () => one(tree, byAttr('data-job', 'confirm-start-box')).props;
  return {
    board, button, box, draw,
    press: async (action: string) => { await act(async () => { (button(action)!.props['onClick'] as () => void)(); }); await draw(); },
    tick: async () => { await act(() => { (box()['onChange'] as (e: unknown) => void)({ currentTarget: { checked: true } }); }); await draw(); },
    words: () => text(tree),
    card: () => renderToString(h(JobStatus, { model })),
    starts: () => send.mock.calls.map(([c]) => c as { op: string; confirm: Record<string, unknown> }).filter(c => c.op === 'start').map(c => c.confirm),
  };
}

type Run = Awaited<ReturnType<typeof runStep>>;

async function startOnce(run: Run, answer: 'motion-confirm' | 'travel-start') {
  await run.tick();
  await run.press('start-job');
  await run.press(answer);
  expect(run.starts()).toHaveLength(1);
}

it('asks with the travel the check found, and starts only after the tick and a press', async () => {
  const run = await runStep(null);
  await startOnce(run, 'motion-confirm');
  await run.board({ ...loaded(null), phase: 'checking', startedAt: 5 });
  expect(run.button('travel-start')).toBeUndefined();
  await run.board(failed(-2));
  expect(run.words()).toContain('Line 3 moves X to -2 mm. X stops at 0 mm.');
  expect(run.words()).toContain('Start part.nc?');
  expect(run.starts()).toHaveLength(1);
  expect(run.box()['checked']).toBe(false);
  expect(run.button('travel-start')!.props['disabled']).toBe(true);
  await run.tick();
  expect(run.button('travel-start')!.props['disabled']).toBeUndefined();
  // The board is read again after a job: the press waits for that.
  await run.board(failed(-2), { connectionReads: 'read' });
  expect(run.button('travel-start')!.props['disabled']).toBe(true);
  await run.board(failed(-2));
  await run.press('travel-start');
  expect(run.starts()[1]).toEqual({ unhomed: true, workZero: true, spindle: true, travel: past(-2).text });
  expect(run.button('travel-start')).toBeUndefined();
});

it('the question asked again names the bit in the spindle, and sends it only with the new tick (C42)', async () => {
  withJobTools();
  const live = { ...snap().live, outputsOff: true, spe: 0, spc: 0, sps: 0, cof: 0, com: 0 };
  const withTool = <T extends ReturnType<typeof job>>(j: T): T => ({ ...j, report: { ...j.report!, toolChanges: [2], firstTool: { index: 1, tool: 1 } } });
  const run = await runStep(null);
  await run.board(withTool(loaded(null)), { live });
  await startOnce(run, 'motion-confirm');
  await run.board({ ...withTool(loaded(null)), phase: 'checking', startedAt: 5 }, { live });
  await run.board(withTool(failed(-2)), { live });
  expect(run.words()).toContain('T1, 3.175 mm 2-flute up-cut in the spindle');
  expect(run.button('travel-start')!.props['disabled']).toBe(true);
  await run.tick();
  await run.press('travel-start');
  const tool = { job: 1, number: 1, epoch: 1 };
  expect(run.starts().map(confirm => confirm['tool'])).toEqual([tool, tool]);
});

describe('a failed start ends a job, so the board\'s zero is unknown until it is read again (SQ-4)', () => {
  const unknown = { values: { ofs: { value: null, status: -1, at: 0 } }, connectionReads: 'read' };

  async function failedWithZeroUnknown(): Promise<Run> {
    const run = await runStep(null);
    await startOnce(run, 'motion-confirm');
    await run.board({ ...loaded(null), phase: 'checking', startedAt: 5 });
    await run.board(failed(-2), unknown);
    expect(run.words()).toBe('');
    expect(run.card()).not.toContain('did not start');
    return run;
  }

  it('asks once the zero is back, and the question stands', async () => {
    const run = await failedWithZeroUnknown();
    await run.board(failed(-2));
    expect(run.words()).toContain('Line 3 moves X to -2 mm.');
    await run.board(failed(-2));
    expect(run.button('travel-start')).toBeDefined();
    // Another zero than the one it was asked with still takes it away.
    await run.board(failed(-2), { values: { ofs: { value: { x: 11, y: 20, z: -5 }, status: 0, at: 1 } } });
    expect(run.button('travel-start')).toBeUndefined();
    expect(run.starts()).toHaveLength(1);
  });

  it.each([
    ['the zero read gets no answer', 'The job did not start.', { ...unknown, connectionReads: 'silent' }],
    ['the board stops answering', 'The job did not start.', { ...unknown, connectionReads: null, overlays: ['STALE'] }],
    ['the connection is lost', 'Connection lost', { ...unknown, connectionReads: null, overlays: ['LOST'] }],
  ])('when %s the card says "%s", and nothing is asked later', async (_name, said, end) => {
    const run = await failedWithZeroUnknown();
    await run.board(failed(-2), end);
    expect(run.card()).toContain(said);
    await run.board(failed(-2));
    expect(run.button('travel-start')).toBeUndefined();
  });

  it('does not ask when the person went to another step meanwhile', async () => {
    const run = await failedWithZeroUnknown();
    jobStep.value = 'zero';
    await run.draw();
    jobStep.value = 'run';
    await run.board(failed(-2));
    expect(run.button('travel-start')).toBeUndefined();
  });
});

it('asks again when the number that was answered is an old one, and Cancel leaves it at that', async () => {
  const run = await runStep(-2);
  await startOnce(run, 'travel-start');
  await run.board({ ...loaded(-2), phase: 'checking', startedAt: 5 });
  await run.board(failed(-22.126));
  expect(run.words()).toContain('Line 3 moves X to -22.126 mm.');
  await run.press('travel-cancel');
  await run.draw();
  expect(run.words()).toBe('');
  expect(run.starts()).toHaveLength(1);
});

it.each<[string, number | null, (run: Run) => void]>([
  ['the finding was answered and Pause ended the check', -2, () => {}],
  ['the check found nothing', null, () => {}],
  ['the page is on another step', -5, () => { jobStep.value = 'zero'; }],
])('does not ask again when %s', async (_name, reach, change) => {
  const run = await runStep(-2);
  await startOnce(run, 'travel-start');
  await run.board({ ...loaded(-2), phase: 'checking', startedAt: 5 });
  change(run);
  await run.board(failed(reach, 'The job did not start: Pause was pressed.'));
  expect(run.words()).toBe('');
  // Nor later, when the page is back on the Run step.
  jobStep.value = 'run';
  await run.draw();
  expect(run.words()).toBe('');
  expect(run.starts()).toHaveLength(1);
});

it('"The job did not start" is said on the card only once the question is answered with Cancel', async () => {
  const run = await runStep(null);
  await startOnce(run, 'motion-confirm');
  await run.board({ ...loaded(null), phase: 'checking', startedAt: 5 });
  await run.board(failed(-2));
  expect(run.button('travel-start')).toBeDefined();
  expect(run.card()).not.toContain('did not start');
  await run.press('travel-cancel');
  expect(run.card()).toContain('The job did not start.');
});

it('a start that failed for another reason says so at once', async () => {
  const run = await runStep(-2);
  await startOnce(run, 'travel-start');
  await run.board({ ...loaded(-2), phase: 'checking', startedAt: 5 });
  await run.board(failed(-2, 'The job did not start: Pause was pressed.'));
  expect(run.card()).toContain('Pause was pressed.');
});

it('a question left open closes when another tab starts a job, and does not come back over its receipt (SQ-2)', async () => {
  const run = await runStep(-2);
  await run.tick();
  await run.press('start-job');
  expect(run.button('travel-start')).toBeDefined();
  await run.board({ ...loaded(-2), phase: 'running', startedAt: 5 });
  expect(run.words()).toBe('');
  await run.board(failed(-2, 'Stopped.'));
  expect(run.words()).toBe('');
  expect(run.starts()).toHaveLength(0);
});

it('a finding that comes long after the start is not a question of that start', async () => {
  const run = await runStep(-2);
  await startOnce(run, 'travel-start');
  await run.board({ ...loaded(-2), phase: 'running', startedAt: 5 });
  await run.board(failed(-30));
  expect(run.words()).toBe('');
});
