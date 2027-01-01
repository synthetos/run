/** A jog of A (owner, 2027-01-01): steps in degrees only, and never while the board counts A as a length. */
import { expect, it } from 'vitest';
import { JOBS_RELEASE_NO_FI, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';

async function board(aam: number) {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb } },
    session: { release: { ...JOBS_RELEASE_NO_FI, settings: true }, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { xam: 1, yam: 1, zam: 1, aam },
  });
  h.session.read(['x', 'y', 'z', 'a']);
  await h.run(400);
  h.session.bindRotary(h.session.state.epoch, String(h.session.state.identity?.id), 1);
  return h;
}

const step = { intent: 'jog', axes: { a: 1 }, distanceMm: 90, feed: 1000 } as const;

it('sends a step of A as one move, its speed as given', async () => {
  const h = await board(1);
  expect(h.session.request(step)).toEqual({ allowed: true });
  await h.run(8000);
  expect(writes(h).filter(line => line.includes(' A'))).toEqual(['G21 G91 G1 A90 F1000']);
  expect(h.session.snapshot.motion).toBeNull();
  expect(h.session.snapshot.overlays).toEqual([]);
});

it.each([{ a: 1 }, { x: 1, a: -1 }] as const)('refuses %j while the board counts A as a length', async axes => {
  const h = await board(3);
  expect(h.session.snapshot.rotaryAvailable).toBe(true);
  expect(h.session.request({ ...step, axes })).toMatchObject({ allowed: false, reason: 'The board counts A as a length.', remedy:'Set A to Standard on the Board page.' });
  await h.run(500);
  expect(writes(h).some(line => line.includes(' A'))).toBe(false);
  expect(h.session.request({ ...step, axes: { x: 1 }, distanceMm: 1 })).toEqual({ allowed: true });
});

it('has no Hold on A', async () => {
  const h = await board(1);
  const hold = { intent: 'jog', distanceMm: null, feed: 1000, owner: 'workspace', holdId: 'h' } as const;
  expect(h.session.request({ ...hold, axes: { a: 1 } })).toMatchObject({ allowed: false, reason: 'A turns in steps only.' });
  expect(h.session.request({ ...hold, axes: { x: 1 } })).toEqual({ allowed: true });
});
