/** Stock is done when the person passed it or the file states it; Zero when the board has it (bench 201: checks nobody gave). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, plannedZero, reviseJob, SEED_JOB, withSetup, type Job } from '../src/workspace/jobModel.ts';
import type { ZeroPoint } from '../src/workspace/jobUi.ts';
import { jobStep, type JobStep } from '../src/workspace/jobWorkflow.ts';
import { nextStep, passStock } from '../src/workspace/passedSteps.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { liveModel, snap } from './jobFixtures.ts';

const CUTS = 'G21 G90 G17\nS9000 M3\nG0 Z5\nG0 X0 Y0\nG1 Z-1 F200\nG1 X40 F900\nG1 Y40\nG1 X0\nG1 Y0\nG0 Z5\nM5\nM30\n';
const STATED = '(Work zero: front-left corner, top of stock.)\n(Stock 200 x 140 x 6.35)\n';

function open(text: string): Job {
  const bytes = new TextEncoder().encode(text);
  const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
  const job = { ...SEED_JOB, file: { projectId: null, fileId: null, name: 'part.nc', hash: preview.hash, size: bytes.length } };
  currentFile.value = { name: 'part.nc', bytes, preview };
  activeJobStore.value.value = job;
  return job;
}

/** A board, homed or not, with its work zero at `ofs` in machine mm. */
function board(ofs: ZeroPoint, extra: Record<string, unknown> = {}) {
  return liveModel(snap({ missingSwitchAxes: [], job: null, values: { ofs: { value: ofs, status: 0, at: 0 } }, ...extra })).model;
}

function states(current: JobStep = 'file', model: ReturnType<typeof board> | null = null): Record<'stock' | 'zero', string | undefined> {
  const { steps } = stepValues({ state: { status: 'ready', fileName: 'part.nc', result: currentFile.value!.preview! } } as never, model, current);
  return { stock: steps[1]?.state, zero: steps[2]?.state };
}

let before: Job | null;
beforeEach(() => { before = activeJobStore.value.peek(); });
afterEach(() => { activeJobStore.value.value = before; currentFile.value = null; jobStep.value = 'file'; });

describe('Stock and Zero in the step bar', () => {
  it('stay to do on Run’s own defaults, however far the person looked ahead', () => {
    open(CUTS);
    expect(states()).toEqual({ stock: 'todo', zero: 'todo' });
    expect(states('run')).toEqual({ stock: 'todo', zero: 'todo' });
  });

  it('Stock is done when the file states it and the job uses it; a stated zero is not yet on the board', () => {
    const job = open(STATED + CUTS);
    expect(states()).toEqual({ stock: 'done', zero: 'todo' });
    activeJobStore.value.value = withSetup(job, { stock: { ...job.setup.stock, width: 210 } });
    expect(states().stock).toBe('todo');
    activeJobStore.value.value = withSetup(job, { stock: { ...job.setup.stock, thickness: 9 } });
    expect(states().stock).toBe('todo');
  });

  // Walk of 2026-12-31: Next alone gave Zero a tick, with no machine connected.
  it('Zero is done only while the board’s zero is the plan’s', () => {
    const plan = plannedZero(open(CUTS));
    expect(states('file', board(plan))).toMatchObject({ zero: 'done' });
    expect(states('file', board({ ...plan, x: plan.x + 1 }))).toMatchObject({ zero: 'todo' });
    // Not homed, not trusted, not read, not connected: nothing to compare.
    expect(states('file', board(plan, { missingSwitchAxes: ['x', 'y', 'z'] }))).toMatchObject({ zero: 'todo' });
    expect(states('file', board(plan, { overlays: ['UNKNOWN'] }))).toMatchObject({ zero: 'todo' });
    expect(states('file', board(plan, { values: {} }))).toMatchObject({ zero: 'todo' });
    expect(states('file', board(plan, { base: 'NOT_CONNECTED' }))).toMatchObject({ zero: 'todo' });
  });

  it('Next passes Stock and not Zero, and a new job revision keeps that', () => {
    const job = open(CUTS);
    nextStep('file', 'stock');
    expect(states()).toEqual({ stock: 'todo', zero: 'todo' });
    nextStep('stock', 'zero');
    expect(states()).toEqual({ stock: 'done', zero: 'todo' });
    nextStep('zero', 'check');
    expect(jobStep.value).toBe('check');
    activeJobStore.value.value = reviseJob(job, {});
    expect(states()).toEqual({ stock: 'done', zero: 'todo' });
  });

  it('Stock starts again with another file, and with another job', () => {
    const job = open(CUTS);
    passStock(job);
    expect(states().stock).toBe('done');
    const other = open(CUTS + '\n');
    expect(states().stock).toBe('todo');
    passStock(other);
    activeJobStore.value.value = { ...other, id: 'another' };
    expect(states().stock).toBe('todo');
  });

  it('never hide a cut that leaves the stock', () => {
    const job = open(CUTS);
    activeJobStore.value.value = withSetup(job, { stock: { ...job.setup.stock, width: 20 } });
    expect(states('file', board(plannedZero(activeJobStore.value.peek()!))).zero).toBe('needs');
  });
});

describe('the zero Run reads from the cuts', () => {
  const words = () => {
    const html = renderToString(h(PlacePanel, { job: activeJobStore.value.value!, edit: () => {}, advanced: false, travel: null }));
    return /data-place="file-zero"[^>]*>([^<]*)</.exec(html)?.[1]?.replaceAll('&#39;', "'");
  };
  it('is called a guess, unless the file states it', () => {
    open(CUTS);
    expect(words()).toBe("Run's guess from the cuts: front-left corner, top.");
    // The height is still a guess when the file names only the point.
    open('(Work zero: front-left corner.)\n' + CUTS);
    expect(words()).toBe("Run's guess from the cuts: front-left corner, top.");
    open(STATED + CUTS);
    expect(words()).toBe("Your file's zero: front-left corner, top.");
  });
});
