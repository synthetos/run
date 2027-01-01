/** What the page offers once the board restarted: no answer that trusts its position, and no zero that matches. */
import { RESET_AND_RECONNECT } from '@synthetos/safety';
import { expect, it } from 'vitest';
import { boardZeroCheck } from '../src/workspace/boardZeroCheck.ts';
import { positionQuestion } from '../src/workspace/unknownQuestion.ts';
import { snap } from './jobFixtures.ts';

const refused = { positionCount: { trusted: false, zeros: ['x', 'y', 'z'] } };
const reloaded = { notices: { adviseEstop: false, previousLiveSession: true } };

it.each([['a fault', {}, true], ['a reload', reloaded, false]])('after %s the trusting answer is there only while the count is unbroken', (_name, extra, setPosition) => {
  expect(positionQuestion(snap(extra), {}).verify).not.toBeNull();
  // After a reload Set position… is in the Position card, as before.
  expect(positionQuestion(snap({ ...extra, ...refused }), {})).toMatchObject({ verify: null, setPosition });
});

it.each([[{}], [reloaded]])('in an alarm only a reset is left, and the question says so', (extra) => {
  const alarm = snap({ ...extra, ...refused, live: { ...snap().live, machineClass: 'alarm' } });
  expect(positionQuestion(alarm, {})).toMatchObject({ verify: null, setPosition: false, body: RESET_AND_RECONNECT });
});

it("the board's work zero matches no plan until it is set again, for any one axis", () => {
  const zero = { x: 10, y: 20, z: -5 };
  expect(boardZeroCheck(snap(), zero).zero.state).toBe('match');
  const after = boardZeroCheck(snap({ positionCount: { trusted: true, zeros: ['z'] } }), zero);
  expect(after.zero.state).toBe('differs');
  expect(after.established).toBe(false);
  expect(boardZeroCheck(null, zero).established).toBe(false);
});
