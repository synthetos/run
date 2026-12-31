/** Stock and Zero are done only when the person passed them, or the file states them (bench 201: checks nobody gave). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, plannedZero, reviseJob, SEED_JOB, withDatum, withSetup, type Job } from '../src/workspace/jobModel.ts';
import { jobStep, type JobStep } from '../src/workspace/jobWorkflow.ts';
import { nextStep, passStep } from '../src/workspace/passedSteps.ts';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';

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

function states(current: JobStep = 'file'): Record<'stock' | 'zero', string | undefined> {
  const { steps } = stepValues({ state: { status: 'ready', fileName: 'part.nc', result: currentFile.value!.preview! } } as never, null, current);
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

  it('are done when the file states them and the job uses them', () => {
    const job = open(STATED + CUTS);
    expect(states()).toEqual({ stock: 'done', zero: 'done' });
    activeJobStore.value.value = withSetup(job, { stock: { ...job.setup.stock, width: 210 } });
    expect(states()).toEqual({ stock: 'todo', zero: 'done' });
    activeJobStore.value.value = withSetup(job, { stock: { ...job.setup.stock, thickness: 9 } });
    expect(states().stock).toBe('todo');
    activeJobStore.value.value = { ...job, placement: { ...job.placement, zeroFrom: 'machine', plannedZero: plannedZero(job) } };
    expect(states()).toEqual({ stock: 'done', zero: 'todo' });
    activeJobStore.value.value = withDatum(job, { corner: 'front-left', height: 'bottom' });
    expect(states()).toMatchObject({ stock: 'done' });
    expect(states().zero).not.toBe('done');
  });

  it('are done one at a time with Next, and a new job revision keeps that', () => {
    const job = open(CUTS);
    nextStep('file', 'stock');
    expect(states()).toEqual({ stock: 'todo', zero: 'todo' });
    nextStep('stock', 'zero');
    expect(states()).toEqual({ stock: 'done', zero: 'todo' });
    nextStep('zero', 'check');
    expect(jobStep.value).toBe('check');
    activeJobStore.value.value = reviseJob(job, {});
    expect(states()).toEqual({ stock: 'done', zero: 'done' });
  });

  it('start again with another file, and with another job', () => {
    const job = open(CUTS);
    passStep(job, 'stock');
    passStep(job, 'zero');
    expect(states()).toEqual({ stock: 'done', zero: 'done' });
    const other = open(CUTS + '\n');
    expect(states()).toEqual({ stock: 'todo', zero: 'todo' });
    passStep(other, 'stock');
    activeJobStore.value.value = { ...other, id: 'another' };
    expect(states().stock).toBe('todo');
  });

  it('never hide a cut that leaves the stock', () => {
    const job = open(CUTS);
    passStep(job, 'zero');
    activeJobStore.value.value = withSetup(job, { stock: { ...job.setup.stock, width: 20 } });
    expect(states().zero).toBe('needs');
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
