import { expect, it } from 'vitest';
import { jobHarness, writes } from './jobHarness.ts';

it('requires visible evidence for this epoch and releases a held jog without help from the page', async () => {
  const h = await jobHarness();
  const pulse = h.session.watchPage();
  const epoch = h.session.snapshot.epoch;
  const identity = { owner: 'workspace', holdId: 'a' };
  const jog = { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 600, ...identity } as const;
  const mark = writes(h).length;
  expect(h.session.request(jog).allowed).toBe(false);
  pulse(epoch, 2, false);
  pulse(epoch, 1, true);
  pulse(epoch - 1, 3, true);
  expect(h.session.request({ ...jog, distanceMm: 1 }).allowed).toBe(false);
  expect(writes(h).slice(mark)).toEqual([]);
  pulse(epoch, 3, true);
  expect(h.session.request(jog).allowed).toBe(true);
  await h.run(200);
  expect(writes(h).slice(mark).join(' ')).toContain('G1');
  pulse(epoch, 2, false);
  expect(writes(h).slice(mark)).not.toContain('!');
  pulse(epoch, 4, false);
  await h.run(1);
  expect(writes(h).slice(mark)).toContain('!');
  expect(h.session.request({ intent: 'jog', renew: true, ...identity }).allowed).toBe(false);
  expect(h.session.stopJob().allowed).toBe(true);
});
