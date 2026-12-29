/**
 * The job page text sweep (docs/superpowers/specs/2026-11-16-first-run-design.md §7): the reassurance lines are
 * gone and step 4 hints what Check does. The warning bar and /safety say the stop rules once.
 */
import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { AccountNotice } from '../src/live/accountNotice.tsx';
import { activeJobStore, SEED_JOB } from '../src/workspace/jobModel.ts';
import { stepStatus } from '../src/workspace/views/run/steps.tsx';
import { root, text } from './tree.ts';

describe('job page text sweep (spec §7)', () => {
  it('the account notice has no "never need an account" line', () => {
    expect(text(root(h(AccountNotice, { signInHref: null })))).not.toContain('never need an account');
  });

  it('shows round stock by diameter and thickness', () => {
    const before = activeJobStore.value.peek();
    const stock = { ...SEED_JOB.setup.stock, shape: 'round' as const, diameter: 100, thickness: 6.35 };
    try {
      activeJobStore.value.value = { ...SEED_JOB, setup: { ...SEED_JOB.setup, stock } };
      expect(stepStatus('stock', { state: { status: 'idle' } } as never, null)).toBe('Ø100 × 6.35 mm');
    } finally {
      activeJobStore.value.value = before;
    }
  });

  it('step 4 hints what Check does when no file is open', () => {
    const parts = { state: { status: 'idle', ready: true, fileName: null } } as never;
    expect(stepStatus('check', parts, null)).toBe('Review the safety verdict');
  });
});
