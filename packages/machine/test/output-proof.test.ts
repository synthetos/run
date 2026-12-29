import { expect, it } from 'vitest';
import { jobHarness, start, zigzag, writes } from './jobHarness.ts';

it.each(['cw','ccw','mist','flood'] as const)('revokes the idle off proof before %s can reach the board', async output => {
  const h = await jobHarness();
  expect(h.session.snapshot.live.outputsOff).toBe(true);
  const request = output === 'mist' || output === 'flood' ? { intent: 'spindleOn', output } as const
    : { intent: 'spindleOn', output: 'spindle', direction: output, rpm: 800 } as const;
  expect(h.session.request(request).allowed).toBe(true);
  expect(h.session.snapshot.live.outputsOff).not.toBe(true);
  await h.run(400);
  expect(writes(h).join(' ')).toContain(({ cw: 'M3', ccw: 'M4', mist: 'M7', flood: 'M8' })[output]);
  expect(h.session.snapshot.live.outputsOff).not.toBe(true);
});

it('retires the proof when starting a job before any output changes', async () => {
  const h = await jobHarness();
  expect(h.session.snapshot.live.outputsOff).toBe(true);
  await start(h, zigzag(2));
  expect(h.session.snapshot.live.outputsOff).not.toBe(true);
});
