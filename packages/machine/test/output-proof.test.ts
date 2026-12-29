import { Driver } from './sessionDriver.ts';
import { withOutputProof } from '../src/session/outputProof.ts';
import { expect, it } from 'vitest';
import { JOBS_RELEASE, EN_APPROVED, jobHarness, start, zigzag, writes } from './jobHarness.ts';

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

it('does not accept a complete all-off push during a held job', async () => {
  const h = await jobHarness();
  await start(h, zigzag(10));
  await h.run(400);
  expect(h.session.request({ intent: 'feedhold' }).allowed).toBe(true);
  await h.run(1000);
  expect(h.session.snapshot.base).toBe('HELD');
  const d = new Driver({ release: JOBS_RELEASE, manifest: EN_APPROVED });
  d.state = h.session.state;
  d.at = h.clock.now() + 1;
  d.line(JSON.stringify({ sr: { spe: 0, spc: 0, sps: 0, cof: 0, com: 0 } }));
  expect(d.state.live.outputsOff).toBe(false);
});

it('revokes proof for a Resume spindle restart independently of the job phase', async () => {
  const h = await jobHarness();
  const state = h.session.state;
  expect(state.live.outputsOff).toBe(true);
  const effect = { kind: 'writeLine', epoch: state.epoch, line: 'M3 S12000', seq: 1, token: 'gc', motion: { intent: 'resume' } } as const;
  const result = withOutputProof(state, { type: 'intent', request: { intent: 'resume' }, at: h.clock.now() }, { state, effects: [effect] });
  expect(result.state.live.outputsOff).toBe(false);
});
