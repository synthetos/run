/**
 * Zero pressed right after a jog, on a link that answers slowly: the open file was checked again with the position read
 * from before the jog, and stayed so. A file with its own G92 starts from where the tool stands, so its travel was
 * wrong both ways, until the next zero. Start always reads everything again.
 */
import { expect, it } from 'vitest';
import { confirmFor, JOBS_RELEASE_NO_FI, load, runUntil, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, PROBE_EEPROM } from './probeHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** From the tool: 5 mm up. Z travels to 60. */
const OWN_ZERO = 'G21 G90\nG92 X0 Y0 Z0\nG0 Z5\nG92.1\nM30';
const PLAIN = 'G21 G90\nG0 Z5\nM30';

const idle = (h: Harness) => h.session.state.motion === null;
const checked = (h: Harness) => idle(h) && ['ready', 'blocked'].includes(h.session.snapshot.job?.phase ?? '');

/** Homed, the file open, the tool at machine Z `at` and zeroed there; each answer takes 20 ms. */
async function zeroedAt(at: number, text: string): Promise<Harness> {
  const h = harness('en', {
    device: { start: 'ready', rxm: 1, build: BUILD_450_02, eeprom: { ...PROBE_EEPROM, xam: 1, yam: 1, zam: 1, aam: 0, xtm: 100, ytm: 100, zsn: 0, zsx: 1, zsv: 1500, ztn: 0, ztm: 60, xsn: 1, xsv: 1500, ysn: 1, ysv: 1500 } },
    faults: { faults: [{ kind: 'latency', direction: 'toHost', fromMs: 0, toMs: 1e9, extraMs: 20 }] },
    session: { manifest: EN_450_02_APPROVED, release: JOBS_RELEASE_NO_FI },
  });
  void h.session.connect(PORT);
  await h.run(8000);
  expect(h.session.read(['x', 'y', 'z', 'a'])).toEqual({ allowed: true });
  await h.run(1000);
  expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.base === 'IDLE_HOMED', 60_000)).toBe(true);
  await load(h, text);
  expect(await runUntil(h, () => checked(h))).toBe(true);
  await h.run(1000);
  if (at !== 60) await jog(h, at - 60);
  await h.run(1000);
  await zero(h);
  return h;
}

async function jog(h: Harness, mm: number): Promise<void> {
  expect(h.session.request({ intent: 'jog', feed: 1500, distanceMm: Math.abs(mm), axes: { z: mm < 0 ? -1 : 1 } })).toEqual({ allowed: true });
  expect(await runUntil(h, () => idle(h), 20_000, 1)).toBe(true);
}

async function zero(h: Harness): Promise<void> {
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.notices.change?.kind === 'done' && checked(h))).toBe(true);
  await h.run(1000);
}

const block = (h: Harness) => h.session.snapshot.job?.report?.travel?.block?.text;

it('lowered, then zeroed at once: the travel is that of the new place', async () => {
  const h = await zeroedAt(60, OWN_ZERO);
  expect(block(h)).toContain('Z would reach machine 65 mm');
  await jog(h, -20);
  await zero(h);
  expect(h.session.snapshot.live.mpo.z).toBeCloseTo(40, 3);
  expect(block(h)).toBeUndefined();
  expect(h.session.snapshot.job?.phase).toBe('ready');
});

it('raised, then zeroed at once: the cut past the top is found', async () => {
  const h = await zeroedAt(40, OWN_ZERO);
  expect(block(h)).toBeUndefined();
  await jog(h, 18);
  await zero(h);
  expect(block(h)).toContain('Z would reach machine 63 mm');
});

it('Start reads everything again: raised after the check, the cut past the top is refused and no line of the file goes out', async () => {
  const h = await zeroedAt(40, OWN_ZERO);
  await jog(h, 18);
  await h.run(1000);
  // Nothing has checked the file since the jog: what stands there is the answer for the old place.
  expect(h.session.snapshot.job?.phase).toBe('ready');
  expect(block(h)).toBeUndefined();
  const from = writes(h).length;
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  expect(await runUntil(h, () => !['checking', 'ready'].includes(h.session.snapshot.job?.phase ?? ''))).toBe(true);
  await h.run(3000);
  const sent = writes(h).slice(from);
  expect(sent).toContain('{"mpo":null}');
  expect(sent.filter((line) => /^N\d|G92|G0 ?Z/.test(line))).toEqual([]);
  expect(block(h)).toContain('Z would reach machine 63 mm');
  expect(h.session.snapshot.live.mpo.z).toBeCloseTo(58, 3);
});

it('a zero without a move before it takes no more reads than it did', async () => {
  const h = await zeroedAt(40, PLAIN);
  const from = writes(h).length;
  await zero(h);
  expect(writes(h).slice(from)).not.toContain('{"g59":null}');
  expect(h.session.snapshot.job?.phase).toBe('ready');
});
