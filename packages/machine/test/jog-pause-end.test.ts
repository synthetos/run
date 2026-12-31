/**
 * Pause or Escape during a hold jog ends it (SAFETY H50, bench 201, 2026-12-30): the board kept the queued pieces in its
 * hold, and Resume ran them (6.9 mm) long after the button was let go.
 */
import { STOP_TEXT } from '@synthetos/safety';
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const press = { owner: 'workspace', holdId: 'press-1' } as const;
const HOLD: SessionIntent = { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 1500, ...press };
const x = (h: Harness): number => h.device.snapshot().position[0] as number;
const sent = (h: Harness, from: number): string[] => writes(h).slice(from).filter(w => !w.startsWith('{') && w !== '\\x05');

/** Holds the button for `ms`, renewing as the page does. */
async function holdFor(h: Harness, ms: number): Promise<void> {
  expect(h.session.request(HOLD)).toEqual({ allowed: true });
  for (let t = 0; t < ms; t += 100) {
    await h.run(100);
    h.session.request({ intent: 'jog', renew: true, ...press });
  }
  expect(h.session.snapshot.base).toBe('JOGGING');
}

/** The page sends a Pause twice: straight to its worker, and to every tab. */
it.each([['once', 1], ['twice', 2]])('Pause sent %s: the hold at once, then the queued pieces are cleared and G90 is back', async (_, times) => {
  const h = await jobHarness();
  await holdFor(h, 700);
  const from = writes(h).length;
  for (let i = 0; i < times; i++) expect(h.session.feedhold().allowed).toBe(true);
  await h.run(0);
  expect(writes(h).slice(from, from + times)).toEqual(Array(times).fill('!'));
  // The button is still down, then let go: neither feeds the jog again.
  expect(h.session.request({ intent: 'jog', renew: true, ...press }).allowed).toBe(false);
  expect(h.session.request({ intent: 'feedhold', release: true }).allowed).toBe(true);
  const bases = new Set<string>();
  for (let i = 0; i < 40; i++) {
    await h.run(50);
    bases.add(h.session.snapshot.base);
  }
  expect(bases).not.toContain('HELD');
  expect(sent(h, from)).toEqual([...Array<string>(times).fill('!'), '%', 'G90']);
  expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', motion: null, fault: null, notices: { adviseEstop: false } });
  expect(h.device.snapshot().hold).toBe(0);

  const rest = x(h);
  expect(h.session.request({ intent: 'resume' }).allowed).toBe(false);
  await h.run(5000);
  expect(x(h)).toBe(rest);
  expect(sent(h, from)).not.toContain('~');
  // The next press jogs again.
  await holdFor(h, 300);
  expect(x(h)).toBeGreaterThan(rest);
});

it('Pause on a step jog still holds it, and Resume finishes the step', async () => {
  const h = await jobHarness();
  h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 6, feed: 600 });
  await h.run(250);
  h.session.feedhold();
  await h.run(1500);
  expect(h.session.snapshot).toMatchObject({ base: 'HELD', notices: { motion: { text: STOP_TEXT.paused } } });
  h.session.request({ intent: 'resume' });
  await h.run(3000);
  expect(x(h)).toBeCloseTo(6);
});

it('a paused job keeps its moves: no flush, and Resume goes on', async () => {
  const h = await jobHarness();
  await start(h, zigzag(60));
  expect(await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 5)).toBe(true);
  const from = writes(h).length;
  h.session.feedhold();
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'paused')).toBe(true);
  expect(writes(h).slice(from)).not.toContain('%');
  expect(h.session.request({ intent: 'resume' }).allowed).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 400_000)).toBe(true);
  expect(writes(h).slice(from)).not.toContain('%');
});
