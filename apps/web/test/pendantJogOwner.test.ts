import { expect, it } from 'vitest';
import { parseMotionCommand } from '../src/machine-worker/motionRpc.ts';

it('a page cannot name a pendant owner on start, renewal or release', () => {
  const owner = { pendantId: 'phone', n: 1, gesture: 1 };
  expect(parseMotionCommand({ op: 'jog', owner, holdId: '1', feed: 600, axes: { x: 1 }, distanceMm: null })).toBeNull();
  expect(parseMotionCommand({ op: 'jogRenew', owner, holdId: '1' })).toBeNull();
  expect(parseMotionCommand({ op: 'jogRelease', owner })).toBeNull();
});
