/**
 * After a silence the running time says whether the board restarted in it. When the board refuses that read, its line
 * damaged on the way, it is asked once more; refused again, the position is in doubt (positionCount.ts).
 */
import { expect, it } from 'vitest';
import { runUntil } from './jobHarness.ts';
import { FILE, REFUSED, VERIFY, connected, count, cutting, damaged, done, open, settled, silence } from './restartHarness.ts';

const jog = { intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 } as const;

/** A silence on an idle board that was moved before. */
async function silent(times: number, restart: boolean) {
  const board = await connected();
  await done(board.h, { ...jog, distanceMm: 5, feed: 600 });
  return { h: board.h, reads: await silence(board, times, restart) };
}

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
