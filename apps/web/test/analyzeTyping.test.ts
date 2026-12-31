import { jobStep } from '../src/workspace/jobWorkflow.ts';
/** A board that connects or leaves makes Run read the open file again. Nothing typed in Analyze may go with it. */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { advisorProfiles, advisorRows, machineFields, operationFields, setMachineFields } from '../src/workspace/advisorState.ts';
import * as analysis from '../src/workspace/analysisState.ts';
import { advisorSummary, setOperationField } from '../src/workspace/advisorState.ts';
import { currentFile, previewRead } from '../src/workspace/fileBridge.ts';
import { activeJobStore, cloneJob, newDraftJob, reviseJob } from '../src/workspace/jobModel.ts';
import { machineStore, selectedMachineStore } from '../src/workspace/libraryStores.ts';
import { AnalyzeView } from '../src/workspace/views/AnalyzeView.tsx';
import { useAnalysis } from '../src/workspace/views/useAnalysis.ts';
import { miniHost, type MiniNode } from './miniDom.ts';

const SOURCE = 'G21 G90 G17\n(1 Outline)\nT1 M6\nS12000 M3\nG0 X0 Y0 Z5\nG1 Z-1 F200\nG1 X30 F600\nG1 Y40\nG0 Z5\nM5\nM30\n';
let host: MiniNode;

/** Publishes the file as the Run view does, checked for a board with this build. */
function publish(source: string, firmwareBuild?: number) {
  const bytes = new TextEncoder().encode(source);
  currentFile.value = { name: 'job.nc', bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full', ...(firmwareBuild === undefined ? {} : { firmwareBuild }) }).result };
  previewRead.value = null;
}
async function open(source: string, hash: string) {
  await act(() => {
    activeJobStore.set(reviseJob(activeJobStore.value.value ?? newDraftJob(), { file: { projectId: null, fileId: null, name: 'job.nc', hash, size: source.length } }));
    currentFile.value = null;
  });
  await act(() => publish(source));
}
/** What a connect does: the file goes away while it is read again, then comes back as a new report. */
async function readAgain(during: () => void = () => {}) {
  await act(beginRead);
  await act(during);
  await act(() => publish(SOURCE, 450.07));
}
const field = (name: string) => host.find('data-advisor-field', name);
const fire = (node: MiniNode, event: string) => act(() => { node.dispatchEvent(new Event(event)); });
const enter = (node: MiniNode, value: string) => act(() => { node.enter(value); });

beforeEach(async () => {
  vi.useFakeTimers();
  machineStore.set([{ id: 'test', name: 'Test machine', templateId: 'custom', drive: 'screw', travel: { x: 300, y: 300, z: 100 }, spindle: 'Router', createdAt: '2026-11-03' }]);
  selectedMachineStore.set('test');
  host = miniHost();
  function Probe() { return h(AnalyzeView, { analysis: useAnalysis(null), onView: () => {} }); }
  await act(() => { render(h(Probe, null), host as unknown as HTMLElement); });
  await open(SOURCE, 'a');
});
afterEach(async () => {
  await act(() => { render(null, host as unknown as HTMLElement); });
  currentFile.value = null;
  activeJobStore.set(null);
  advisorProfiles.set({});
  previewRead.value = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps a half-typed speed, its field and the open card while the file is read again', async () => {
  const lowest = field('minRpm')!, highest = field('maxRpm')!;
  await fire(lowest, 'focus');
  await enter(lowest, '12000');
  await fire(lowest, 'blur');
  await fire(highest, 'focus');
  await enter(highest, '24');
  await readAgain(() => {
    expect(field('maxRpm') === highest).toBe(true);
    highest.enter('240');
  });
  expect(field('maxRpm') === highest).toBe(true);
  expect(highest.value).toBe('240');
  await enter(highest, '24000');
  await fire(highest, 'blur');
  expect(machineFields.value).toMatchObject({ minRpm: '12000', maxRpm: '24000' });
});

it('keeps an operation’s card, its answers and the half-typed one', async () => {
  await fire(host.find('data-action', 'analyze-next')!, 'click');
  const depth = field('ap')!, stepover = field('ae')!;
  await enter(depth, '1.5');
  await fire(depth, 'blur');
  await enter(stepover, '2.');
  await readAgain();
  expect(field('ae') === stepover).toBe(true);
  expect([depth.value, stepover.value]).toEqual(['1.5', '2.']);
  expect(operationFields(advisorRows.value[0]!.operation.id)).toMatchObject({ ap: '1.5' });
});

it('stays on the machine card when its last answer was just given', async () => {
  await act(() => setMachineFields({ frame: 'hobby', spindle: 'vfd', minRpm: '6000', maxRpm: '24000', powerKw: '1.5', xy: '5000', z: '1000' }));
  const highest = field('maxRpm');
  expect(highest).not.toBeNull();
  await readAgain();
  expect(field('maxRpm') === highest).toBe(true);
});

it('lets go of the file when another one opens or it is closed', async () => {
  await fire(host.find('data-action', 'analyze-next')!, 'click');
  const depth = field('ap')!;
  await enter(depth, '1.5');
  await fire(depth, 'blur');
  await open(SOURCE.replace('X30', 'X31'), 'b');
  expect(operationFields(advisorRows.value[0]!.operation.id)).toEqual({});
  expect(field('ap')).toBeNull();
  // Close clears the file, then makes a job without one (fileBridge.ts closeJob).
  await act(() => { currentFile.value = null; });
  await act(() => activeJobStore.set(cloneJob(activeJobStore.value.value!)));
  expect(host.find('data-analyze', 'empty')).not.toBeNull();
  expect(advisorRows.value).toEqual([]);
});

function beginRead() {
  previewRead.value = { loading: true };
  currentFile.value = null;
}

it('withdraws verdicts during a read and shows the preview error without losing machine facts', async () => {
  await act(() => setMachineFields({ minRpm: '6500' }));
  await act(beginRead);
  expect(host.textContent).toContain('Reading the file again.');
  expect(host.textContent).not.toContain('Nothing to fix in the file');
  expect(advisorSummary.value).toContain('open a cutting file');
  await act(() => { previewRead.value = { loading: false, error: 'File read failed.' }; });
  expect(host.textContent).toContain('File read failed.');
  expect(advisorRows.value).toEqual([]);
  expect(machineFields.value['minRpm']).toBe('6500');
});

it('drops the old reading and answers even if a different file never arrives', async () => {
  const id = advisorRows.value[0]!.operation.id;
  await act(() => setOperationField(id, 'ap', '3'));
  await act(beginRead);
  expect(operationFields(id)).toMatchObject({ ap: '3' });
  await act(() => activeJobStore.set(reviseJob(activeJobStore.value.value!, {
    file: { projectId: null, fileId: null, name: 'job.nc', hash: 'other', size: SOURCE.length },
  })));
  expect(host.find('data-analyze', 'empty')).not.toBeNull();
  expect(operationFields(id)).toEqual({});
});

it('clears the estimate request while waiting and requests only the fresh preview', async () => {
  const request = vi.spyOn(analysis, 'requestEstimate');
  await readAgain(() => expect(request.mock.calls.map(([file]) => file)).toEqual([null]));
  expect(request.mock.calls[1]?.[0] === currentFile.value).toBe(true);
});

it('Back to Job without a history entry returns to Run during an active job', async () => {
  const before = jobStep.value;
  const onView = vi.fn();
  vi.stubGlobal('history', { state: null });
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  function Active() {
    const live = { message: { snapshot: { base: 'RUNNING', job: { phase: 'running' } } } } as never;
    return h(AnalyzeView, { analysis: { ...useAnalysis(null), live }, onView });
  }
  try {
    jobStep.value = 'stock';
    await act(() => { render(h(Active, null), host as unknown as HTMLElement); });
    await fire(host.find('data-action', 'analyze-back')!, 'click');
    expect(onView).toHaveBeenCalledWith('job');
    expect(jobStep.value).toBe('run');
  } finally { jobStep.value = before; }
});
