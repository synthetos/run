/**
 * Stop job in a dwell, when the board misses the `!` (SD-1). In a dwell the speed is 0, so the speed cannot show that
 * the `!` was lost: it goes out again at every poll until the board holds. M5 and M9 wait for that proof.
 */
import { describe, expect, it } from 'vitest';
import { EN_APPROVED, jobHarness, runUntil, start, writes } from './jobHarness.ts';
import { BUILD_450_02 } from './probeHarness.ts';
import type { Harness } from './sessionHarness.ts';

const HOLD = 0x21;
/** Both hold in a dwell; 450.01 takes no `!` there. */
const BUILDS = [450.07, 450.09] as const;
const SPINDLE = ['M3 S500', 'M8', 'G4 P5', 'G1 X10'];
const PLAIN = ['G4 P5', 'G1 X10'];

async function dwelling(fb: number, body: readonly string[]): Promise<Harness> {
  const h = await jobHarness({
    rxm: 1,
    device: { build: { ...BUILD_450_02, fb } },
    session: { manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map((b) => ({ ...b, fb })) } },
  });
  await start(h, ['G21 G90 F600', ...body, 'M30'].join('\n'));
  await h.run(1275);
  // The dwell is accepted, nothing moves, and the move behind it waits.
  expect(h.session.state.dwellWait).not.toBeNull();
  expect(h.device.snapshot()).toMatchObject({ velocity: 0, hold: 0 });
  expect(h.device.snapshot().position[0]).toBe(0);
  return h;
}

/** At speed 0 with a hold, or with nothing left to run. */
function still(h: Harness): boolean {
  const d = h.device.snapshot();
  return d.velocity === 0 && (d.hold !== 0 || d.cycleState === 'off');
}

/** Loses the next `n` hold bytes. `held`: whether the board was still when the first `%`, M5 or M9 went out. */
function watch(h: Harness, n: number): { lost: number; held: boolean | null } {
  const seen: { lost: number; held: boolean | null } = { lost: 0, held: null };
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => {
    if (bytes.length === 1 && bytes[0] === HOLD && seen.lost < n) {
      seen.lost += 1;
      return;
    }
    const text = new TextDecoder().decode(bytes);
    if (/^(%|M5|M9)/.test(text)) seen.held ??= still(h);
    send(bytes);
  };
  return seen;
}

/** Presses Stop job. Returns the time until the job has ended, ms. */
async function stop(h: Harness): Promise<number> {
  expect(h.session.stopJob().allowed).toBe(true);
  let ms = 0;
  while (h.session.snapshot.job?.phase !== 'stopped' && ms < 8000) {
    await h.run(10);
    ms += 10;
  }
  return ms;
}

describe.each(BUILDS)('on %d', (fb) => {
  it.each([1, 2].flatMap((lost) => [['with the spindle on', SPINDLE, lost], ['without a spindle', PLAIN, lost]] as const))('a dwell %s (%j), the first %i lost: stopped at once, not after 3 s', async (_name, body, lost) => {
    const h = await dwelling(fb, body);
    const seen = watch(h, lost);
    expect(await stop(h)).toBeLessThan(700);
    await h.run(6000);
    expect(seen).toEqual({ lost, held: true });
    expect(h.session.snapshot.fault).toBeNull();
    expect(h.session.snapshot.job?.phase).toBe('stopped');
    const d = h.device.snapshot();
    expect(d).toMatchObject({ velocity: 0, spindle: 'off', coolant: { mist: false, flood: false } });
    expect(d.position[0]).toBe(0);
  });

  it('a `!` that arrives is not sent again', async () => {
    const h = await dwelling(fb, SPINDLE);
    const mark = writes(h).length;
    const seen = watch(h, 0);
    expect(await stop(h)).toBeLessThan(700);
    await h.run(6000);
    expect(writes(h).slice(mark).filter((w) => w === '!')).toEqual(['!']);
    expect(seen.held).toBe(true);
    expect(h.session.snapshot.fault).toBeNull();
  });

  it('no `!` ever arrives: the fault after 3 s as before, and no M5 before it', async () => {
    const h = await dwelling(fb, SPINDLE);
    const mark = writes(h).length;
    watch(h, Infinity);
    expect(h.session.stopJob().allowed).toBe(true);
    expect(await runUntil(h, () => h.session.snapshot.fault !== null, 5000)).toBe(true);
    expect(h.session.snapshot.fault?.cause).toBe('stopNotConfirmed');
    expect(writes(h).slice(mark).filter((w) => /^(M5|M9|%)/.test(w))).toEqual([]);
  });
});

it.each([450.04, 450.09].flatMap((fb) => [0, 1, Infinity].map((lost) => [fb, lost] as const)))('on %d the last dwell is over and the board rests, the job has not ended yet; %d lost: stopped, no fault, nothing left held', async (fb, lost) => {
  const h = await dwelling(fb, ['M3 S500', 'G4 P2']);
  // The M30 behind the dwell has turned the spindle off.
  const over = (): boolean => h.device.snapshot().spindle === 'off' && h.device.snapshot().cycleState === 'off';
  expect(await runUntil(h, over, 5000)).toBe(true);
  expect(h.session.state.dwellWait).not.toBeNull();
  const seen = watch(h, lost);
  expect(await stop(h)).toBeLessThan(3000);
  await h.run(6000);
  expect(seen.held).toBe(true);
  expect(h.session.snapshot.fault).toBeNull();
  expect(h.device.snapshot()).toMatchObject({ velocity: 0, hold: 0, spindle: 'off' });
});

it('a board that takes no `!` in a dwell holds at the first move after it, with the one that came again', async () => {
  const h = await dwelling(450.01, ['M3 S500', 'G4 P3', 'G1 X100']);
  const seen = watch(h, 1);
  expect(await stop(h)).toBeLessThan(3000);
  expect(h.session.snapshot.fault).toBeNull();
  expect(seen.held).toBe(true);
  const at = h.device.snapshot().position[0];
  expect(at).toBeLessThan(10);
  await h.run(5000);
  expect(h.device.snapshot().position[0]).toBe(at);
});
