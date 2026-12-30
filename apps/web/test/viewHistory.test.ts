import { expect, it, vi } from 'vitest';
import { readView, returnFromAnalyze, routeView, storedStep } from '../src/workspace/viewHistory.ts';

it('accepts only known view fragments and does not reinterpret anchors as Job', () => {
  expect(readView('')).toBe('job');
  expect(readView('#analyze')).toBe('analyze');
  expect(readView('#board-pane-inputs')).toBeNull();
  expect(readView('#../board')).toBeNull();
});

it('canonicalizes shortcuts without replaying commands from the address', () => {
  expect(routeView('setup')).toBe('job');
  expect(routeView('tools')).toBe('library');
  expect(readView('#setup')).toBeNull();
  expect(readView('#tools')).toBeNull();
  expect(routeView('start')).toBeNull();
});

it('restores only known step names, never an action from a history entry', () => {
  for (const step of ['file', 'stock', 'zero', 'check', 'run']) expect(storedStep({ step })).toBe(step);
  for (const state of [null, {}, { step: 'start' }, { step: 'place' }, { step: ['run'] }]) expect(storedStep(state)).toBeUndefined();
});

it('only goes back from Analyze when this entry came from a Job step', () => {
  const back = vi.fn();
  try {
    vi.stubGlobal('location', { hash: '#analyze' });
    vi.stubGlobal('history', { state: {}, length: 2, back });
    expect(returnFromAnalyze()).toBe(false);
    vi.stubGlobal('history', { state: { fromJob: 'check' }, length: 2, back });
    expect(returnFromAnalyze()).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
