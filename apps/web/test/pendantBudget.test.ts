import { afterEach, expect, it, vi } from 'vitest';
import { FRAME_BURST, FRAMES_PER_SECOND } from '../../../workers/run/src/pendantLimits.ts';
import { FrameBudget } from '../../../workers/run/src/pendantBudget.ts';
import { frameBudget, Outbox, replyBudget } from '../src/cloud/pendant/budget.ts';

afterEach(() => vi.useRealTimers());

it('bounds status delay through 30 seconds of 25 logs/s and 4 status updates/s', async () => {
  vi.useFakeTimers();
  const box = new Outbox();
  let pending = -1;
  let longest = 0;
  let newest = 0;
  let count = 0;
  let logs = 0;
  let maxLogs = 0;
  const schedule = () => {
    void box.drain(async value => {
      if (value.kind === 'log') {
        if (pending >= 0) logs++;
        return;
      }
      expect(value.position?.[0]).toBe(newest);
      maxLogs = Math.max(maxLogs, logs);
      count++;
      pending = -1;
    }, schedule);
  };
  for (let ms = 0; ms < 30000; ms += 10) {
    if (ms % 40 === 0) box.push({ kind: 'log', line: 'ok' }, schedule);
    if (ms % 250 === 0) {
      if (pending < 0) { pending = ms; logs = 0; }
      newest = ms;
      box.push({ kind: 'status', state: 'idle', position: [ms, 0, 0], progress: null }, schedule);
    }
    if (pending >= 0) longest = Math.max(longest, ms - pending);
    vi.advanceTimersByTime(10);
    await Promise.resolve();
  }
  expect(longest).toBeLessThanOrEqual(650);
  expect(maxLogs).toBeLessThanOrEqual(12);
  expect(count).toBeGreaterThan(40);
});

it('discards a scheduled drain after clear', async () => {
  const box = new Outbox();
  const seen: string[] = [];
  box.push({ kind: 'log', line: 'ok' }, () => {});
  box.clear();
  await box.drain(async value => { seen.push(value.kind); }, () => {});
  expect(seen).toEqual([]);
  const schedule = vi.fn();
  box.push({ kind: 'log', line: 'next' }, schedule);
  expect(schedule).toHaveBeenCalledOnce();
});

it('keeps sustained watch traffic and ticks within the actual relay budget', () => {
  expect([FRAMES_PER_SECOND, FRAME_BURST]).toEqual([50, 100]);
  const relay = new FrameBudget();
  const socket = {};
  const budget = frameBudget();
  const reply = replyBudget();
  let replies = 0;
  let sent = 0;
  let refused = 0;
  for (let now = 0; now < 10000; now += 5) {
    while (reply(now)) {
      replies++;
      if (!relay.take(socket, now)) refused++;
    }
    if (budget(now)) {
      sent++;
      if (!relay.take(socket, now)) refused++;
    }
  }
  expect(sent).toBe(207);
  expect(replies).toBe(95);
  expect(refused).toBe(0);
});
