/**
 * Pause in the last dwell of a file, or just after it, with no move behind it (PZ-1). The board finishes the file, so
 * nothing is left to hold: the job is paused as soon as the dwell's time is over, and Resume ends it.
 */
import { expect, it } from 'vitest';
import { EN_APPROVED, jobHarness, runUntil, start } from './jobHarness.ts';
import { BUILD_450_02 } from './probeHarness.ts';
import type { Harness } from './sessionHarness.ts';

const NOT_CONFIRMED = 'Pause not confirmed. Use your E-stop if it’s still moving.';
/** 450.01 takes no `!` in a dwell, 450.09 holds there. */
const BUILDS = [450.01, 450.09] as const;

async function running(fb: number, body: readonly string[]): Promise<Harness> {
  const h = await jobHarness({
    rxm: 1,
    device: { build: { ...BUILD_450_02, fb } },
    session: { manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map((b) => ({ ...b, fb })) } },
  });
  await start(h, ['G21 G90 F600', ...body, 'M30'].join('\n'));
  return h;
}
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const pause = (h: Harness) => expect(h.session.request({ intent: 'feedhold' })).toEqual({ allowed: true });

/** At 3000 ms only the old build is still waiting: 450.09 has reported the end of the dwell, and the job is done. */
const AFTER_START = [...BUILDS.flatMap((fb) => [500, 1500, 2100].map((ms) => [fb, ms] as const)), [450.01, 3000] as const];
it.each(AFTER_START)('on %d, Pause %i ms after Start: paused, and Resume ends the job', async (fb, ms) => {
  const h = await running(fb, ['M4 S500', 'G4 P2', 'M5']);
  await h.run(ms);
  expect(phase(h)).toBe('ending');
  pause(h);
  expect(await runUntil(h, () => phase(h) !== 'pausing', 6000)).toBe(true);
  expect(phase(h)).toBe('paused');
  expect(h.session.snapshot.base).toBe('HELD');
  expect(h.session.snapshot.notices.motion?.text).toMatch(/^Paused/);
  expect(await h.session.resumeChecked({ intent: 'resume' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => phase(h) === 'done', 10_000)).toBe(true);
});

it.each(BUILDS)('on %d, Pause in a dwell with a move behind it: paused only once the board holds', async (fb) => {
  const h = await running(fb, ['G1 X2', 'G4 P2', 'G1 X100']);
  await h.run(1500);
  pause(h);
  expect(await runUntil(h, () => phase(h) === 'paused', 10_000)).toBe(true);
  expect(h.session.state.live.hold).not.toBe(0);
  await h.run(1000);
  const at = h.session.state.live.mpo.x;
  await h.run(5000);
  expect(h.session.state.live.mpo.x).toBe(at);
  expect(at).toBeLessThan(50);
});

it('a board that never takes the Pause: not confirmed for as long as it moves, and the Pause goes out again', async () => {
  const h = await running(450.09, ['G4 P1', 'G1 X100']);
  await h.run(2000);
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  let lost = 0;
  h.endpoint.hostWrite = (bytes) => { if (bytes.length === 1 && bytes[0] === 0x21) lost += 1; else send(bytes); };
  pause(h);
  await h.run(6000);
  expect(h.session.state.live.vel).toBeGreaterThan(0);
  expect(phase(h)).toBe('pausing');
  expect(h.session.snapshot.notices.motion?.text).toBe(NOT_CONFIRMED);
  expect(lost).toBeGreaterThan(5);
});
