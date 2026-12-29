import { expect, it } from 'vitest';
import { FRAME_BURST, FRAMES_PER_SECOND } from '../../../workers/run/src/pendantLimits.ts';
import { FrameBudget } from '../../../workers/run/src/pendantBudget.ts';
import { frameBudget } from '../src/cloud/pendant/budget.ts';

it('keeps sustained watch traffic and ticks within the actual relay budget', () => {
  expect([FRAMES_PER_SECOND, FRAME_BURST]).toEqual([50, 100]);
  const relay = new FrameBudget();
  const socket = {};
  const budget = frameBudget();
  let sent = 0;
  let refused = 0;
  for (let now = 0; now < 10000; now += 5) {
    if (now % 500 === 0 && !relay.take(socket, now)) refused++;
    if (budget(now)) {
      sent++;
      if (!relay.take(socket, now)) refused++;
    }
  }
  expect(sent).toBe(207);
  expect(refused).toBe(0);
});
