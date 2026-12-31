import { expect, it } from 'vitest';
import { stepOf, fills, timeLeft } from '../src/workspace/views/firmware/updateSteps.ts';

it('groups the actual update phases and leaves recovery and terminal states to their own cards', () => {
  expect(['authorizing', 'entering', 'enter', 'identify', 'backup', 'saving', 'write', 'verify', 'final', 'crc', 'exit', 'reconnecting', 'done', 'failed', 'recovery'].map(stepOf))
    .toEqual([1, 1, 1, 1, 1, 1, 2, 3, 3, 3, 4, 4, null, null, null]);
});
it('never fills a future quarter or divides by zero', () => {
  expect(fills({ phase: 'write', done: 10, of: 40 })).toEqual([1, .25, 0, 0]);
  expect(fills({ phase: 'verify', done: 19, of: 10 })).toEqual([1, 1, 1, 0]);
  expect(fills({ phase: 'entering', done: 1, of: 0 })).toEqual([0, 0, 0, 0]);
});
it('waits for ten pages of one operation and rounds to ten seconds', () => {
  const start = { done: 20, of: 130, at: 1000 };
  const end = { ...start, done: 30, at: 6200 };
  expect(timeLeft([start])).toBeNull();
  expect(timeLeft([start, { ...end, done: 29 }])).toBeNull();
  expect(timeLeft([start, end])).toBe(50);
  expect(timeLeft([start, { ...end, of: 100 }])).toBeNull();
  expect(timeLeft([start, { ...end, at: 900 }])).toBeNull();
  expect(timeLeft([start, { ...end, done: 130 }])).toBeNull();
});
