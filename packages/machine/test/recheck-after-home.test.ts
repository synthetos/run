/**
 * An open file is checked again when a homing ends (RW-6). Its travel was judged with that axis not homed: until the
 * next zero the page still said "Z isn't homed", and asked about a limit that the homed board can now be held against.
 */
import { expect, it } from 'vitest';
import { confirmFor, JOBS_RELEASE_NO_FI, load, runUntil, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';
import type { Harness } from './sessionHarness.ts';

type Axis = 'x' | 'y' | 'z';
/** Z travels from 0 to 40. */
const FITS = 'G21 G90\nG53 G0 Z30\nM30';
const PAST = 'G21 G90\nG53 G0 Z65\nM30';

async function open(text: string | null): Promise<Harness> {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb }, rxm: 1 },
    session: { release: { ...JOBS_RELEASE_NO_FI, settings: true }, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map((b) => ({ ...b, fb })) } },
    eeprom: { xam: 1, yam: 1, zam: 1, aam: 0, xsn: 1, xsv: 1500, xtm: 150, ysn: 1, ysv: 1500, ytm: 150, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 40 },
  });
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(400);
  if (text === null) return h;
  await load(h, text);
  expect(await runUntil(h, () => checked(h))).toBe(true);
  return h;
}
const job = (h: Harness) => h.session.snapshot.job;
const checked = (h: Harness) => job(h)?.phase === 'ready' || job(h)?.phase === 'blocked';
const travel = (h: Harness) => job(h)?.report?.travel;

async function home(h: Harness, axis: Axis): Promise<void> {
  expect(h.session.request({ intent: 'home', axes: [axis] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null && h.session.state.notices.homedAxes?.includes(axis) === true, 60_000)).toBe(true);
  await h.run(1500);
  expect(checked(h)).toBe(true);
}

it('a cut past the limit: a question before homing, a block once the axis is homed', async () => {
  const h = await open(PAST);
  expect(travel(h)).toMatchObject({ block: null, confirm: { past: { axis: 'Z' } } });
  await home(h, 'z');
  expect(travel(h)).toMatchObject({ block: { line: 2 }, confirm: null });
  expect(job(h)?.phase).toBe('blocked');
  expect(h.session.startJob([], confirmFor(h)).allowed).toBe(false);
});

it('homing another axis leaves the question about this one', async () => {
  const h = await open(PAST);
  await home(h, 'x');
  expect(travel(h)).toMatchObject({ block: null, confirm: { past: { axis: 'Z' } } });
});

it('a file that fits stays ready; only reads go out for the check, and the next jog moves once', async () => {
  const h = await open(FITS);
  const from = writes(h).length;
  await home(h, 'z');
  expect(job(h)?.phase).toBe('ready');
  expect(writes(h).slice(from).filter((line) => !/^\{"[a-z0-9]+":null\}$/.test(line)).filter((line) => !line.includes('G28.2'))).toEqual([]);
  const jog = writes(h).length;
  expect(h.session.request({ intent: 'jog', feed: 1000, distanceMm: 1, axes: { z: -1 } })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null)).toBe(true);
  expect(writes(h).slice(jog).filter((line) => line.includes('G91 G1'))).toHaveLength(1);
});

it.each([
  ['a step', { distanceMm: 1 }],
  ['a hold', { distanceMm: null, owner: 'workspace', holdId: 'one' }],
])('%s pressed while that check runs is dropped: the page knows of the check as the homing ends, and nothing moves later', async (_label, press) => {
  const h = await open(FITS);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null && h.session.state.notices.homedAxes?.includes('z') === true, 60_000, 1)).toBe(true);
  // From the first moment without the homing the buttons have their reason: "Checking the file…".
  expect(job(h)?.phase).toBe('loading');
  const from = writes(h).length;
  const jog = { intent: 'jog', axes: { z: -1 }, feed: 600, ...press } as Parameters<typeof h.session.request>[0];
  expect(h.session.request(jog).allowed).toBe(false);
  await h.run(3000);
  expect(job(h)?.phase).toBe('ready');
  expect(h.session.state.motion).toBeNull();
  expect(h.session.state.notices.motion?.kind).not.toBe('refused');
  expect(writes(h).slice(from).filter((line) => line.includes('G1'))).toEqual([]);
});

it('a homing without an open file asks for no check', async () => {
  const h = await open(null);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(20_000);
  expect(job(h)).toBeNull();
});
