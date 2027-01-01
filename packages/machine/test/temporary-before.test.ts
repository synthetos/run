/** What G92 was before the press is what "nothing shifted" compares with, also when it is read again while the change runs (CF-5). */
import { expect, it } from 'vitest';
import { jobHarness, runUntil, writes } from './jobHarness.ts';

it.each([0, 5, 20, 60])('a G92 read asked for %i ms after the press is not taken for the value before it', async (wait) => {
  const h = await jobHarness({ rxm: 1 });
  const press = async (request: object, ms = 4000) => {
    expect(h.session.request(request as never)).toEqual({ allowed: true });
    await h.run(ms);
  };
  await press({ intent: 'jog', axes: { x: 1 }, distanceMm: 10, feed: 1000 });
  await press({ intent: 'tempOffset', axes: ['x'] });
  await press({ intent: 'jog', axes: { x: -1 }, distanceMm: 10, feed: 1000 });
  // X is at machine 0 with a shift of 10: this G92 X0 takes the shift away.
  const from = writes(h).length;
  await press({ intent: 'tempOffset', axes: ['x'] }, wait);
  expect(h.session.read(['g92'])).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.notices.change?.kind === 'done' && h.session.state.motion === null && writes(h).length > from + 3, 10_000)).toBe(true);
  await h.run(3000);
  expect(h.session.state.notices.change?.text).toBe('G92 was sent. Its value is 0.');
});
