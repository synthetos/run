/**
 * The job page text sweep (docs/superpowers/specs/2026-11-16-first-run-design.md §7): the reassurance lines are
 * gone and step 4 hints what Check does. The warning bar and /safety say the stop rules once.
 */
import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { AccountNotice } from '../src/live/accountNotice.tsx';
import { activeJobStore, SEED_JOB } from '../src/workspace/jobModel.ts';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { root, text } from './tree.ts';

describe('job page text sweep (spec §7)', () => {
  it('opens on File and keeps Zero separate from choosing a file', () => {
    const parts = { state: { status: 'idle', ready: true, fileName: null } } as never;
    expect(jobStep.value).toBe('file');
    const { steps } = stepValues(parts, null, jobStep.value);
    expect(steps.map(step => step.label)).toEqual(['File', 'Stock', 'Zero', 'Check', 'Run']);
    expect(steps[0]).toMatchObject({ value: 'None open', state: 'current' });
    expect(stepValues({ state: { status: 'loading', fileName: 'part.nc' } } as never, null, 'stock').steps[0]?.value).toBe('part.nc');
  });

  it('the account notice has no "never need an account" line', () => {
    expect(text(root(h(AccountNotice, { signInHref: null })))).not.toContain('never need an account');
  });

  it('shows round stock by diameter and thickness', () => {
    const before = activeJobStore.value.peek();
    const stock = { ...SEED_JOB.setup.stock, shape: 'round' as const, diameter: 100, thickness: 6.35 };
    try {
      activeJobStore.value.value = { ...SEED_JOB, setup: { ...SEED_JOB.setup, stock } };
      expect(stepValues({ state: { status: 'idle' } } as never, null, 'stock').steps[1]?.value).toBe('Ø100 × 6.35 mm');
    } finally {
      activeJobStore.value.value = before;
    }
  });

  it('step 4 hints what Check does when no file is open', () => {
    const parts = { state: { status: 'idle', ready: true, fileName: null } } as never;
    expect(stepValues(parts, null, 'check').steps[3]?.value).toBe('Review the safety verdict');
  });
});

describe('guided Job step states', () => {
  const preview = (blocked = false, warn = 0) => ({ state: { status: 'ready', result: {
    hash: 'sample', segments: { lineToVertex: [0], kinds: [] }, tools: { lines: [], tools: [] }, sourceLines: [], summary: { blocked, counts: { warn } },
  } } } as never);
  const live = (phase: string, hash = 'sample') => ({ live: { value: { message: {
    snapshot: { base: 'IDLE_HOMED', positionCount: { start: null }, job: { phase, hash } },
  } } } } as never);

  it('does not declare a blocked or pending board check done, and ignores another file', () => {
    const check = (phase: string, hash = 'sample') => stepValues(preview(), live(phase, hash), 'run').steps[3];
    expect(check('blocked')).toMatchObject({ state: 'blocked', value: 'Blocked' });
    expect(check('loading')).toMatchObject({ state: 'todo', value: 'Checking…' });
    expect(check('blocked', 'previous')).toMatchObject({ value: 'File read' });
    expect(stepValues(preview(), null, 'run').steps[3]?.value).toBe('File read');
  });

  it('keeps a checked file ticked away from Run and does not tick a finding after a job', () => {
    const model = { live: { value: { message: { snapshot: { base: 'IDLE_HOMED', positionCount: { start: null }, job: {
      phase: 'ready', hash: 'sample', report: { blocked: false },
    } } } } } } as never;
    expect(stepValues(preview(), model, 'stock').steps[3]).toMatchObject({ value: 'File checked', state: 'done' });
    expect(stepValues(preview(false, 1), live('done'), 'run').steps[3]).toMatchObject({ state: 'needs' });
  });

  it('preserves a warning or a block when navigating away from Check', () => {
    const warning = stepValues(preview(false, 1), null, 'run');
    expect(warning.steps[3]).toMatchObject({ state: 'needs', value: 'Review findings' });
    expect(warning.steps[4]).toMatchObject({ state: 'blocked', value: 'Connect machine' });
    expect(stepValues(preview(true), null, 'check').steps[3]).toMatchObject({ state: 'blocked', value: 'Blocked' });
    expect(stepValues(preview(), null, 'check').progress).toBe(70);
  });

  it('marks completed preparation during execution and finishes only the matching file', () => {
    const running = stepValues(preview(), live('toolChange'), 'run');
    expect(running.steps.slice(0, 4).every(step => step.state === 'done')).toBe(true);
    expect(running.steps[4]?.value).toBe('Tool change');
    expect(running.progress).toBe(90);
    expect(stepValues(preview(), live('done'), 'run').progress).toBe(100);
    expect(stepValues(preview(), live('done', 'old'), 'run').progress).toBe(90);
    expect(stepValues(preview(), live('stopped'), 'run').progress).toBe(90);
  });

  // The step has two short lines (job-widths.fake-serial.ts measures the longest): the strip already says that a job runs.
  it('says on the Run step only what is new in the phase', () => {
    const said = (phase: string) => stepValues(preview(), live(phase), 'run').steps[4]?.value;
    expect(['draining', 'ending', 'refused', 'outputsOff'].map(said))
      .toEqual(['Stopping at the next stop point', 'Finishing', 'A line was refused', 'Turning the spindle and coolant off']);
    expect(['checking', 'preparing', 'running', 'paused', 'breakpoint', 'programStop'].map(said))
      .toEqual(['Checking again with this board', 'Preparing (line mode)', 'Job running', 'Paused', 'Stopped at a breakpoint', 'Program stop']);
  });
});
