/**
 * A hold jog at a manual tool change (review JP-1, 2026-12-31): the press was allowed and every renewal refused with
 * "A job is running.", so the jog ended by its keep-alive after 500 ms while the button was still down.
 */
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { MOTION_LIMITS } from '../src/session/motion/limits.ts';
import { confirmFor, jobHarness, load, runUntil, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const TC = ['G21 G90', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M30'].join('\n');
const press = { owner: 'workspace', holdId: 'press-1' } as const;
const HOLD: SessionIntent = { intent: 'jog', axes: { z: 1 }, distanceMm: null, feed: 600, ...press };
const RENEW: SessionIntent = { intent: 'jog', renew: true, ...press };
const z = (h: Harness): number => h.device.snapshot().position[2] as number;

async function atToolChange(): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await load(h, TC);
  h.session.startJob([], confirmFor(h));
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange', 20_000)).toBe(true);
  return h;
}

async function hold(h: Harness, ms: number): Promise<void> {
  expect(h.session.request(HOLD)).toEqual({ allowed: true });
  for (let t = 0; t < ms; t += 100) {
    await h.run(100);
    expect(h.session.request(RENEW)).toEqual({ allowed: true });
  }
}

const atTheChange = (h: Harness) => {
  expect(h.session.snapshot).toMatchObject({ base: 'PROGRAM_PAUSED', motion: null, fault: null, job: { phase: 'toolChange' } });
  expect(h.device.snapshot().hold).toBe(0);
};

it.each([
  ['letting go', { intent: 'feedhold', release: true }],
  ['Pause', { intent: 'feedhold' }],
] as const)('Z moves for as long as the button is held, %s ends it, and the job stays at the change', async (_, end) => {
  const h = await atToolChange();
  const from = z(h);
  await hold(h, 2000);
  expect(z(h) - from).toBeGreaterThan(15);
  expect(h.session.request(end).allowed).toBe(true);
  expect(h.session.request(RENEW).allowed).toBe(false);
  expect(await runUntil(h, () => h.session.state.motion === null, 5000)).toBe(true);
  await h.run(200);
  atTheChange(h);
  const rest = z(h);
  await h.run(2000);
  expect(z(h)).toBe(rest);
});

it('without renewals the deadline still ends it', async () => {
  const h = await atToolChange();
  await hold(h, 300);
  const from = writes(h).length;
  await h.run(MOTION_LIMITS.keepAliveMs + 50);
  expect(writes(h).slice(from)).toContain('!');
  expect(h.session.request(RENEW).allowed).toBe(false);
  await runUntil(h, () => h.session.state.motion === null, 5000);
  await h.run(200);
  atTheChange(h);
});

it('nothing else gets through while it runs: another press, another owner, a second jog, a zero', async () => {
  const h = await atToolChange();
  await hold(h, 300);
  const refused: readonly SessionIntent[] = [
    { ...RENEW, holdId: 'press-2' },
    { ...RENEW, owner: 'phone' },
    { ...HOLD, holdId: 'press-2' },
    { intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 600 },
    { intent: 'setWorkZero', axes: ['z'] },
    { intent: 'home', axes: ['z'] },
  ];
  for (const request of refused) expect(h.session.request(request).allowed, JSON.stringify(request)).toBe(false);
});

it('a renewal while the job itself runs, or with no jog at the change, is refused', async () => {
  const h = await jobHarness({ rxm: 1 });
  await load(h, ['G21 G90', 'G1 X20 F600', 'T1 M6', 'G1 X0', 'M30'].join('\n'));
  h.session.startJob([], confirmFor(h));
  expect(await runUntil(h, () => h.session.snapshot.base === 'RUNNING')).toBe(true);
  expect(h.session.request(RENEW).allowed).toBe(false);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange', 20_000)).toBe(true);
  expect(h.session.request(RENEW).allowed).toBe(false);
});
