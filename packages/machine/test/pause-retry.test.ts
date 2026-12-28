import { expect, it } from 'vitest';
import { onJobPoll, onJobResume } from '../src/session/job.ts';
import type { JobPhase } from '../src/session/types.ts';
import { ready, tx, withJob } from './jobLayerHarness.ts';

const moving = { stat: 5, hold: 0, vel: 300, qr: 20, failed: false };
const held = { stat: 6, hold: 6, vel: 0, qr: 20, failed: false };

it('after an accepted Resume a late moving sample writes nothing', async () => {
  const s = await ready();
  const { t, fx } = tx({ ...withJob(s, { phase: 'paused', pauseAt: 1, confirmed: 2 }),
    base: 'HELD', live: { ...s.live, ...held }, polled: held });
  expect(onJobResume(t, { intent: 'resume' }, 500).allowed).toBe(true);
  expect(fx).toContainEqual(expect.objectContaining({ kind: 'writeRealtime', name: 'resume' }));
  const afterResume = fx.length;
  const queue = t.s.queue;
  t.set({ polled: moving });
  onJobPoll(t, 501);
  expect(fx.slice(afterResume)).toEqual([]);
  expect(t.s.queue).toEqual(queue);
  expect(t.s.job).toMatchObject({ phase: 'running', pauseAt: null });
  expect(fx.filter(e => e.kind === 'writeRealtime').map(e => e.name)).toEqual(['resume']);
});

// The board's reply rate sets the pace. A cap or minimum spacing would change behaviour and needs owner approval.
it('retries on every completed poll cycle while the board still reports moving and not held', async () => {
  const s = await ready();
  const { t, fx } = tx(withJob(s, { phase: 'pausing', confirmed: 0, pauseAt: 0 }));
  for (const at of [2, 4, 6, 2000, 2001, 5000]) {
    const before = fx.length;
    t.set({ polled: moving, queue: [] });
    onJobPoll(t, at);
    expect(fx.slice(before).filter(e => e.kind === 'writeRealtime').map(e => e.name)).toEqual(['feedhold']);
    expect(t.s.queue.map(q => q.token)).toEqual(['stat', 'hold', 'vel', 'qr']);
    expect(t.s.job?.phase).toBe('pausing');
    if (at <= 2000) expect(t.s.notices.motion?.kind).not.toBe('failed');
    else expect(t.s.notices.motion).toMatchObject({ kind: 'failed', at: 2001, text: expect.stringContaining('E-stop') });
  }
});

it('a hold sample stops retries and two consecutive confirmations enter paused', async () => {
  const s = await ready();
  const { t, fx } = tx(withJob(s, { phase: 'pausing', confirmed: 0, pauseAt: 0 }));
  t.set({ polled: held, queue: [] });
  onJobPoll(t, 10);
  expect(t.s.job).toMatchObject({ phase: 'pausing', confirmed: 1 });
  t.set({ polled: held, queue: [] });
  onJobPoll(t, 20);
  expect(t.s.job?.phase).toBe('paused');
  t.set({ polled: moving });
  onJobPoll(t, 30);
  expect(fx.filter(e => e.kind === 'writeRealtime')).toEqual([]);
});

it('one held sample is not a latch if motion returns before confirmation', async () => {
  const s = await ready();
  const { t, fx } = tx({ ...withJob(s, { phase: 'pausing', confirmed: 0, pauseAt: 0 }), polled: held });
  onJobPoll(t, 10);
  expect(t.s.job?.confirmed).toBe(1);
  expect(fx.some(e => e.kind === 'writeRealtime')).toBe(false);
  t.set({ polled: moving, queue: [] });
  onJobPoll(t, 20);
  expect(t.s.job).toMatchObject({ phase: 'pausing', confirmed: 0 });
  expect(fx).toContainEqual(expect.objectContaining({ kind: 'writeRealtime', name: 'feedhold' }));
});

it('only pausing and refused retry, exactly once on one complete moving poll', async () => {
  const s = await ready();
  const counts: Record<JobPhase, 0 | 1> = {
    loading: 0, ready: 0, blocked: 0, checking: 0, preparing: 0, running: 0, draining: 0, ending: 0,
    pausing: 1, paused: 0, refused: 1, outputsOff: 0, toolChange: 0, breakpoint: 0, programStop: 0,
    resuming: 0, done: 0, stopped: 0, failed: 0,
  };
  for (const phase of Object.keys(counts) as JobPhase[]) {
    const stop = phase === 'ending' ? { kind: 'end' as const, index: 3 }
      : phase === 'draining' ? { kind: 'barrier' as const, index: 1 } : null;
    const { t, fx } = tx({ ...withJob(s, { phase, stop, confirmed: 0 }), polled: moving });
    onJobPoll(t, 10);
    const retries = fx.filter(e => e.kind === 'writeRealtime' && e.name === 'feedhold');
    expect(retries, phase).toHaveLength(counts[phase]);
  }
});

it.each(['pausing', 'refused'] as const)('%s never retries on hold, rest or an invalid cycle', async phase => {
  const s = await ready();
  const rest = { stat: 4, hold: 0, vel: 0, qr: 32, failed: false };
  for (const polled of [{ ...moving, hold: 1 }, held, rest, { ...moving, failed: true }, null]) {
    // The live view still shows motion. Only this completed poll can justify a retry.
    const { t, fx } = tx({ ...withJob(s, { phase, confirmed: 0 }), polled, live: { ...s.live, ...moving } });
    onJobPoll(t, 10);
    expect(fx.filter(e => e.kind === 'writeRealtime'), JSON.stringify(polled)).toEqual([]);
  }
});
