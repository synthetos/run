/**
 * From 450.07 on the board itself says "running" for as long as a G4 runs (N99), so its first report of rest is the end
 * of the wait. Before, Run waited the sum of all G4 times of the file once more, reading without a pause all the while.
 *
 * Whether a dwell really runs is taken from what the board does, not from what it says: the M5 behind a dwell switches
 * the spindle off when the dwell is over, and a dwell at the end lasts its own time after the last move.
 */
import { describe, expect, it } from 'vitest';
import { EN_APPROVED, jobHarness, runUntil, start } from './jobHarness.ts';
import { BUILD_450_02 } from './probeHarness.ts';
import type { Harness } from './sessionHarness.ts';

const BUILDS = [450.07, 450.08, 450.09] as const;
/** The polls that confirm rest, and a margin. */
const PROMPT_MS = 1000;

const board = (fb: number): Promise<Harness> => jobHarness({
  rxm: 1,
  device: { build: { ...BUILD_450_02, fb } },
  session: { manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map((b) => ({ ...b, fb })) } },
});

async function job(fb: number, ...lines: readonly string[]): Promise<Harness> {
  const h = await board(fb);
  await start(h, ['G21 G90 F600', ...lines].join('\n'));
  return h;
}

const phase = (h: Harness) => h.session.snapshot.job?.phase;
const spindleOff = (h: Harness) => h.device.snapshot().spindle === 'off';
const atX = (h: Harness, x: number) => Math.abs((h.device.snapshot().position[0] as number) - x) < 1e-6;

/** How long until `done`, in steps of 10 ms. */
async function took(h: Harness, done: () => boolean, most = 30_000): Promise<number> {
  let ms = 0;
  while (!done() && ms < most) {
    await h.run(10);
    ms += 10;
  }
  return ms;
}

describe.each(BUILDS)('on %d the end of a dwell is the one the board reports', (fb) => {
  it.each([
    ['many short ones', Array.from({ length: 60 }, () => 'G4 P0.1'), []],
    ['a long one early in the file', ['G4 P8', 'G1 X1'], []],
    ['a long one before the program end', ['G4 P8'], ['M30']],
  ])('%s: the job is done promptly', async (_name, dwells, end) => {
    const h = await job(fb, 'M3 S500', ...dwells, 'M5', ...end);
    expect(await runUntil(h, () => !spindleOff(h), 5000)).toBe(true);
    expect(await runUntil(h, () => spindleOff(h), 20_000)).toBe(true);
    expect(await took(h, () => phase(h) === 'done')).toBeLessThan(PROMPT_MS);
    expect(h.session.state.dwellWait).toBeNull();
  });

  it.each([['M0', 'programStop'], ['T2 M6', 'toolChange']])('%s after a long dwell is reached promptly', async (stop, reached) => {
    const h = await job(fb, 'M3 S500', 'G4 P8', 'M5', stop, 'G1 X1', 'M30');
    expect(await runUntil(h, () => !spindleOff(h), 5000)).toBe(true);
    expect(await runUntil(h, () => spindleOff(h), 20_000)).toBe(true);
    expect(await took(h, () => phase(h) === reached)).toBeLessThan(PROMPT_MS + 1000);
  });

  it.each([['M0', 'programStop'], ['T2 M6', 'toolChange'], ['', 'done'], ['M30', 'done']])('before %s (%s) nothing counts as rest while the dwell runs', async (next, reached) => {
    const h = await job(fb, 'M3 S500', 'G4 P3', 'M5', ...(next === '' ? [] : [next]));
    expect(await runUntil(h, () => !spindleOff(h), 5000)).toBe(true);
    while (!spindleOff(h)) {
      expect(['running', 'ending', 'draining']).toContain(phase(h));
      await h.run(10);
    }
    expect(await runUntil(h, () => phase(h) === reached, 5000)).toBe(true);
  });

  it('a dwell as the last line of the file runs to its end', async () => {
    const h = await job(fb, 'G1 X2', 'G4 P2');
    expect(await runUntil(h, () => atX(h, 2), 5000)).toBe(true);
    const ms = await took(h, () => phase(h) === 'done');
    expect(ms).toBeGreaterThanOrEqual(1990);
    expect(ms).toBeLessThan(2000 + PROMPT_MS);
  });

  it('Pause in a dwell, and Resume: paused by the hold, and done only when the rest of it is over', async () => {
    const h = await job(fb, 'M3 S500', 'G4 P4', 'M5');
    expect(await runUntil(h, () => !spindleOff(h), 5000)).toBe(true);
    await h.run(500);
    h.session.request({ intent: 'feedhold' });
    expect(await runUntil(h, () => phase(h) === 'paused', 2000)).toBe(true);
    expect(h.device.snapshot()).toMatchObject({ hold: 6, spindle: 'cw' });
    await h.run(500);
    expect(h.session.request({ intent: 'resume' }).allowed).toBe(true);
    while (!spindleOff(h)) {
      expect(['running', 'ending', 'paused']).toContain(phase(h));
      await h.run(10);
    }
    expect(await took(h, () => phase(h) === 'done')).toBeLessThan(PROMPT_MS);
  });

  it('Pause before the dwell has begun: it runs in full after Resume', async () => {
    const h = await job(fb, 'G1 X5', 'G4 P2');
    await h.run(300);
    h.session.request({ intent: 'feedhold' });
    expect(await runUntil(h, () => phase(h) === 'paused', 3000)).toBe(true);
    await h.run(4000);
    expect(h.session.request({ intent: 'resume' }).allowed).toBe(true);
    expect(await runUntil(h, () => atX(h, 5), 5000)).toBe(true);
    const ms = await took(h, () => phase(h) === 'done');
    expect(ms).toBeGreaterThanOrEqual(1990);
    expect(ms).toBeLessThan(2000 + PROMPT_MS);
  });

  it('a typed dwell ends by itself, and no move is taken before', async () => {
    const h = await board(fb);
    expect(h.session.request({ intent: 'typedMove', line: 'G4 P2' }).allowed).toBe(true);
    await h.run(1900);
    expect(h.session.snapshot.notices.typed?.kind).not.toBe('done');
    expect(h.session.request({ intent: 'typedMove', line: 'G1 X1 F100' }).allowed).toBe(false);
    expect(await took(h, () => h.session.snapshot.notices.typed?.kind === 'done')).toBeLessThan(PROMPT_MS);
  });
});

it.each([450.01, 450.04, 450.06])('%d is below the supported builds: the time of the dwells is waited out as before', async (fb) => {
  const h = await job(fb, 'G4 P3', 'G1 X1');
  expect(await runUntil(h, () => atX(h, 1), 8000)).toBe(true);
  expect(await took(h, () => phase(h) === 'done')).toBeGreaterThanOrEqual(3000);
});
