import { expect, it } from 'vitest';
import { onJobPoll, onJobResume } from '../src/session/job.ts';
import { ready, tx, withJob } from './jobLayerHarness.ts';

const moving = { stat: 5, hold: 0, vel: 300, qr: 20, failed: false };
const held = { stat: 6, hold: 6, vel: 0, qr: 20, failed: false };

it('an old moving poll after accepted Resume cannot retry the earlier Pause', async () => {
  const s = await ready();
  const { t, fx } = tx({ ...withJob(s, { phase: 'paused', pauseAt: 1, confirmed: 2 }),
    base: 'HELD', live: { ...s.live, ...held }, polled: held });
  expect(onJobResume(t, { intent: 'resume' }, 500).allowed).toBe(true);
  expect(fx).toContainEqual(expect.objectContaining({ kind: 'writeRealtime', name: 'resume' }));
  t.set({ polled: moving });
  onJobPoll(t, 501);
  expect(t.s.job).toMatchObject({ phase: 'running', pauseAt: null });
  expect(fx.filter(e => e.kind === 'writeRealtime').map(e => e.name)).toEqual(['resume']);
});

it('retries once per completed moving poll even past the warning, then stops on hold', async () => {
  const s = await ready();
  const { t, fx } = tx(withJob(s, { phase: 'pausing', confirmed: 0, pauseAt: 0 }));
  const holds = () => fx.filter(e => e.kind === 'writeRealtime' && e.name === 'feedhold').length;
  for (const [i, at] of [2, 4, 6, 2001, 5000].entries()) {
    t.set({ polled: moving, queue: [] });
    onJobPoll(t, at);
    expect(holds()).toBe(i + 1);
    expect(t.s.queue.map(q => q.token)).toEqual(['stat', 'hold', 'vel', 'qr']);
  }
  expect(t.s.notices.motion?.kind).toBe('failed');
  t.set({ polled: held, queue: [] });
  onJobPoll(t, 5100);
  expect(holds()).toBe(5);
  expect(t.s.job).toMatchObject({ phase: 'pausing', confirmed: 1 });
  onJobPoll(t, 5200);
  expect(t.s.job?.phase).toBe('paused');
  t.set({ polled: moving });
  onJobPoll(t, 5300);
  expect(holds()).toBe(5);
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
