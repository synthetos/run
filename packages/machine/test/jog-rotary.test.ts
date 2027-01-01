/** A jog of A (owner, 2027-01-01): steps in degrees only, and never while the board counts A as a length. */
import { expect, it } from 'vitest';
import { rotaryMode } from '../src/session/homedAxes.ts';
import { rotaryRefusal } from '../src/session/motion/jogRotary.ts';
import type { ReadValue } from '../src/session/types.ts';
import { JOBS_RELEASE_NO_FI, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';

async function board(aam: number, more: Readonly<Record<string, number>> = {}) {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb } },
    session: { release: { ...JOBS_RELEASE_NO_FI, settings: true }, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { xam: 1, yam: 1, zam: 1, aam, ...more },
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

it.each([0, 2])('says that A is off while $aam is %i, not that a machine is missing', async aam => {
  const h = await board(aam);
  expect(h.session.snapshot).toMatchObject({ rotaryAvailable: false, rotaryMode: aam });
  expect(h.session.request(step)).toMatchObject({ allowed: false, reason: 'A is off on the board.', remedy: 'Set A to Standard on the Board page.' });
});

it.each([[0, true], [1, false], [2, false]])('with $zam %i the page is told that Z is disabled: %s', async (zam, disabled) => {
  const h = await board(1, { zam });
  expect(h.session.snapshot.zDisabled).toBe(disabled);
});

it.each(['home', 'setMachinePosition'] as const)('%s of A says what is wrong with A, as a jog does', async intent => {
  const homing = { asn: 1, asx: 0, asv: 600 };
  const on = await board(1, homing);
  const ask = (h: typeof on) => h.session.request({ intent, axes: ['a'] });
  on.session.bindRotary(on.session.state.epoch, 'OTHER', 2);
  expect(ask(on)).toMatchObject({ allowed: false, reason: 'Choose a machine on the Job page first.' });
  const off = await board(2, homing);
  expect(ask(off)).toMatchObject({ allowed: false, reason: 'A is off on the board.', remedy: 'Set A to Standard on the Board page.' });
});

it('says that the mode is missing while it is not read, and asks for a machine only when none is bound', async () => {
  const h = await board(1);
  const { rotary, ...state } = h.session.state;
  const { a: _a, aam: _aam, ...values } = state.values;
  const unbound = { ...state, values };
  const unread = { ...unbound, rotary: rotary as NonNullable<typeof rotary> };
  expect(rotaryMode(unread)).toBeNull();
  expect(rotaryRefusal(unread, step.axes, 90)).toMatchObject({ reason: 'The board has not reported its A axis yet.' });
  expect(rotaryRefusal(unbound, step.axes, 90)).toMatchObject({ reason: 'Choose a machine on the Job page first.' });
});

it('the newest read of the mode counts, in the snapshot as for a press', async () => {
  const h = await board(3);
  const s = h.session.state;
  expect(h.session.snapshot.rotaryMode).toBe(3);
  expect(rotaryRefusal(s, step.axes, 90)).toMatchObject({ reason: 'The board counts A as a length.' });
  // The read-back of a change on the Board page: `aam` alone, newer than the group `a`.
  const group = s.values['a'] as ReadValue;
  const changed = { ...s, values: { ...s.values, aam: { value: 1, status: 0, at: group.at + 1 } } };
  expect(rotaryMode(changed)).toBe(1);
  expect(rotaryRefusal(changed, step.axes, 90)).toBeUndefined();
});

it('has no Hold on A', async () => {
  const h = await board(1);
  const hold = { intent: 'jog', distanceMm: null, feed: 1000, owner: 'workspace', holdId: 'h' } as const;
  expect(h.session.request({ ...hold, axes: { a: 1 } })).toMatchObject({ allowed: false, reason: 'A turns in steps only.' });
  expect(h.session.request({ ...hold, axes: { x: 1 } })).toEqual({ allowed: true });
});
