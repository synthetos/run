import { expect, it } from 'vitest';
import { readView, routeView } from '../src/workspace/viewHistory.ts';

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
