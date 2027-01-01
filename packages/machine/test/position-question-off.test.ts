/**
 * Spindle off while Set position is read back with "Has the machine moved?" open. M5 does not wait for these reads
 * (SAFETY §4.4), and only the complete read-back answers the question: never a read that was lost or came late.
 */
import { expect, it } from 'vitest';
import { LOST_MS, loseOne } from './droppedPressHarness.ts';
import { jobHarness, runUntil, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const SET = { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] } as const;
const OFF = { intent: 'spindleOffNow' } as const;
const open = (h: Harness) => h.session.state.overlays.includes('UNKNOWN');
const change = (h: Harness) => h.session.state.notices.change;

/** The page was loaded again, and the question is open. A board that was on for a while (ms) proves that it stayed on. */
async function asked(onFor = 0): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await h.run(onFor);
  h.endpoint.disconnect();
  await h.run(1000);
  h.session.acknowledgeLost();
  await h.run(500);
  h.endpoint.reconnect();
  await h.run(100);
  void h.session.connect(PORT, { unknown: true });
  await h.run(8000);
  expect(open(h)).toBe(true);
  return h;
}

/** X, Y and Z were set by hand, and their reads have just begun. */
async function readingBack(): Promise<Harness> {
  const h = await asked();
  expect(h.session.request(SET)).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null && change(h)?.kind === 'pending', 3000, 1)).toBe(true);
  return h;
}

const STOPS = [{ intent: 'feedhold' }, { intent: 'stopJob' }, OFF] as const;
it.each(STOPS)('$intent ends Set position with the question open: it stays open, and so do the zeros', async (stop) => {
  const h = await asked(30_000);
  expect(h.session.state.positionCount.zeros).toEqual({});
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['x'] })).toEqual({ allowed: true });
  await h.run(3);
  expect(h.session.request(stop)).toEqual({ allowed: true });
  await h.run(6000);
  expect(change(h)).toMatchObject({ kind: 'failed', unverified: true });
  expect(open(h)).toBe(true);
  // The board may have taken the new position: no saved zero counts until it is set again.
  expect(h.session.state.positionCount.zeros).toMatchObject({ 1: { x: 'doubt', y: 'doubt', z: 'doubt' }, 6: { x: 'doubt', y: 'doubt', z: 'doubt' } });
});

it.each([0, 1, 8, 15, 30])('%s ms into the reads: M5 goes before them, and the last one answers the question', async (wait) => {
  const h = await readingBack();
  await h.run(wait);
  const from = writes(h).length;
  const at = h.clock.now();
  expect(h.session.request(OFF)).toEqual({ allowed: true });
  expect(await runUntil(h, () => writes(h).slice(from).includes('M5'), 1000, 1)).toBe(true);
  expect(h.clock.now() - at).toBeLessThanOrEqual(13);
  while (!writes(h).slice(from).includes('{"home":null}')) {
    expect(open(h)).toBe(true);
    await h.run(1);
  }
  expect(open(h)).toBe(true);
  await h.run(3000);
  expect(writes(h).slice(from, from + 2)).toEqual(['M5', 'M9']);
  expect(open(h)).toBe(false);
  expect(h.session.state.notices.position?.by).toBe('hand');
  expect(change(h)?.kind).toBe('done');
});

it.each(['M5', 'M9', '{"hom":null}', '{"home":null}'])('%s is lost after Spindle off: the question stays open', async (line) => {
  const h = await readingBack();
  const lost = loseOne(h, (text) => text === line);
  expect(h.session.request(OFF)).toEqual({ allowed: true });
  await h.run(LOST_MS + 8000);
  expect(lost.lost).toBe(true);
  expect(change(h)).toMatchObject({ kind: 'failed', unverified: true });
  expect(open(h)).toBe(true);
  expect(h.session.state.notices.position).toBeUndefined();
});

it('the last read is answered too late: the question stays open', async () => {
  const h = await readingBack();
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  const held: Uint8Array[] = [];
  h.endpoint.hostWrite = (bytes) => {
    if (held.length === 0 && new TextDecoder().decode(bytes).trim() === '{"home":null}') held.push(bytes);
    else send(bytes);
  };
  expect(h.session.request(OFF)).toEqual({ allowed: true });
  expect(await runUntil(h, () => change(h)?.kind === 'failed', 2 * LOST_MS, 1)).toBe(true);
  expect(held).toHaveLength(1);
  send(held[0] as Uint8Array);
  await h.run(8000);
  expect(open(h)).toBe(true);
  expect(h.session.state.notices.position).toBeUndefined();
});
