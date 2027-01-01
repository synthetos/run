/**
 * After a silence the running time says whether the board restarted in it. When the board refuses that read, its line
 * damaged on the way, it is asked once more; refused again, the position is in doubt (positionCount.ts).
 */
import { expect, it } from 'vitest';
import { runUntil } from './jobHarness.ts';
import type { SessionIntent } from '../src/session/types.ts';
import { FILE, REFUSED, RESET, SWITCHES, VERIFY, connected, count, cutting, done, fromElsewhere, open } from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';

const jog = { intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 } as const;

/** The board gets the next `times` reads of the running time damaged. `asked` counts all of them. */
function damaged(h: Harness, times: number): { asked: number } {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  const state = { asked: 0 };
  h.endpoint.hostWrite = (bytes) => {
    const line = new TextDecoder().decode(bytes);
    if (!line.startsWith('{"rt"')) return send(bytes);
    state.asked += 1;
    return send(state.asked > times ? bytes : new TextEncoder().encode(line.replace('"rt"', '"r~"')));
  };
  return state;
}

/** A silence on an idle board, ended by an answer: a heartbeat would bring the running time itself. */
async function silent(times: number, restart: boolean) {
  const { h, mute } = await connected();
  await done(h, { ...jog, distanceMm: 5, feed: 600 });
  mute(true);
  if (restart) h.device.receive(RESET, false);
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 30_000)).toBe(true);
  // Away from 0, so that the position alone proves nothing.
  if (restart) fromElsewhere(h, 'G91 G0 X1');
  await h.run(2000);
  const reads = damaged(h, times);
  mute(false);
  expect(h.session.read(['stat'])).toEqual({ allowed: true });
  return { h, reads };
}

const settled = (h: Harness, reads: { asked: number }) => runUntil(h, () => reads.asked === 2 && h.session.state.expected.length === 0 && h.session.state.positionCount.look === undefined, 900, 1);

it('refused once, no restart: asked once more, and nothing is held up', async () => {
  const { h, reads } = await silent(1, false);
  expect(await runUntil(h, () => h.session.state.positionCount.look === 'again', 900, 1)).toBe(true);
  expect(h.session.request(jog).allowed).toBe(false);
  expect(await settled(h, reads)).toBe(true);
  expect(count(h)).toMatchObject({ trusted: true, zeros: {} });
  expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [], fault: null });
  await done(h, jog);
});

it('refused once after a restart: the second read shows it', async () => {
  const { h, reads } = await silent(1, true);
  await h.run(1000);
  expect(reads.asked).toBe(2);
  expect(h.session.snapshot.fault?.detail).toMatch(/restarted/);
  expect(count(h)).toMatchObject({ trusted: false, zeros: open('restart') });
});

it.each([false, true])('refused twice, restarted %s: the position is in doubt, and it is not asked a third time', async (restart) => {
  const { h, reads } = await silent(2, restart);
  expect(await settled(h, reads)).toBe(true);
  expect(h.session.snapshot).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], fault: null });
  expect(count(h)).toMatchObject({ trusted: false, zeros: open('doubt') });
  expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(h.session.request(jog).allowed).toBe(false);
  await h.run(1500);
  expect(reads.asked).toBe(2);
  // Only a board that ran on still sends its heartbeat: that proves the count, and the zeros stay open.
  expect(count(h)).toMatchObject({ trusted: !restart, zeros: open('doubt') });
  expect(h.session.request(VERIFY)).toMatchObject(restart ? REFUSED : { allowed: true });
  if (restart) await done(h, { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }, 500);
  expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [] });
  expect(count(h)).toMatchObject({ trusted: true, zeros: open('doubt') });
});

const MOVES: Record<string, { readonly from?: SessionIntent; readonly move: SessionIntent; readonly held?: true }> = {
  'a jog': { move: { intent: 'jog', axes: { x: 1 }, distanceMm: 60, feed: 300 } },
  'a held jog': { move: { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 300, owner: 'workspace', holdId: 'one' }, held: true },
  'Go to zero': { from: { intent: 'jog', axes: { x: 1 }, distanceMm: 100, feed: 1000 }, move: { intent: 'goToZero', axes: ['x'], safeZ: 0 } },
  homing: { move: { intent: 'home', axes: ['x', 'y', 'z'] } },
};

it.each(Object.keys(MOVES).flatMap((name) => [[name, 2], [name, Infinity]] as const))('during %s, %d refusals: the move still ends, and only then is the position in doubt (RT-2)', async (name, refusals) => {
  const { from, move, held } = MOVES[name]!;
  const { h, mute } = await connected({}, { eeprom: SWITCHES });
  expect(h.session.read(['x', 'y', 'z'])).toEqual({ allowed: true });
  await h.run(500);
  if (from) await done(h, from, 9000);
  expect(h.session.request(move)).toEqual({ allowed: true });
  await h.run(300);
  const reads = damaged(h, refusals);
  mute(true);
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 30_000)).toBe(true);
  mute(false);
  expect(h.session.read(['stat'])).toEqual({ allowed: true });
  expect(await runUntil(h, () => reads.asked >= 2 && h.session.state.positionCount.look !== true, 3000, 1)).toBe(true);
  if (!held) expect(h.session.state.motion).not.toBeNull();
  expect(await runUntil(h, () => h.session.state.motion === null && h.session.state.positionCount.look === undefined && h.session.state.expected.length === 0, 60_000)).toBe(true);
  await h.run(500);
  const doubted = refusals === Infinity;
  expect(h.session.snapshot).toMatchObject({ overlays: doubted ? ['UNKNOWN'] : [], fault: null, motion: null });
  expect(h.session.snapshot.base).not.toBe('JOGGING');
  expect(count(h).zeros).toEqual(doubted ? open('doubt') : {});
});

it('refused twice after a restart: the heartbeat is off, so the next silence asks again and finds it', async () => {
  const { h, reads } = await silent(2, true);
  expect(await settled(h, reads)).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 30_000)).toBe(true);
  expect(h.session.read(['stat'])).toEqual({ allowed: true });
  await h.run(1000);
  expect(h.session.snapshot.fault?.detail).toMatch(/restarted/);
  expect(count(h)).toMatchObject({ trusted: false, zeros: open('restart') });
});

it.each([['stopJob', 1], ['stopJob', 2], ['spindleOffNow', 1], ['spindleOffNow', 2]] as const)('in a paused job %s goes out after %i refusals, and Resume does not', async (stop, refusals) => {
  const { h, mute } = await connected();
  await cutting(h, FILE.replace('G0 Z5', 'M3 S1000\nG0 Z5'));
  expect(h.device.snapshot().spindle).toBe('cw');
  expect(h.session.feedhold()).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.snapshot.base === 'HELD', 10_000)).toBe(true);
  mute(true);
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 60_000)).toBe(true);
  const reads = damaged(h, 2);
  mute(false);
  expect(await runUntil(h, () => (refusals === 1 ? h.session.state.positionCount.look === 'again' : reads.asked === 2 && count(h).zeros[1] !== undefined), 20_000, 1)).toBe(true);
  expect(h.session.snapshot.overlays).toEqual(refusals === 1 ? [] : ['UNKNOWN']);
  expect(h.session.request({ intent: 'resume' }).allowed).toBe(false);
  expect(h.session[stop]()).toEqual({ allowed: true });
  await h.run(15_000);
  expect(h.device.snapshot().spindle).toBe('off');
});
