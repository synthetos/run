/**
 * RL-1: a job ends in a fault, the fault is acknowledged, and the page goes before "Has the machine moved?" is
 * answered. Nothing moved after the page looked, so the next page asks the same question with both answers, when the
 * board has run on and stands where it stood. Real sessions on one simulated board, with the records as the worker
 * feeds them.
 */
import { expect, it } from 'vitest';
import type { RestNote } from '@synthetos/machine';
import { ackedJob, nextPage, type Kept } from '../../../packages/machine/test/restNoteHarness.ts';
import { ID, RESET, REFUSED, VERIFY, count, fromElsewhere, open, setPosition } from '../../../packages/machine/test/restartHarness.ts';
import type { Harness } from '../../../packages/machine/test/sessionHarness.ts';
import { JobRecords } from '../src/machine-worker/jobRecords.ts';

/** The computer's clock in these tests is this far from the session's; one test puts it elsewhere. */
const WALL = 1_800_000_000_000;

const page = (store: Kept, clock: { now(): number }, wall = WALL) => new JobRecords(store, clock, () => clock.now() + wall);

/** The first page has acknowledged, and its last write is done. */
async function left(acknowledge = true) {
  const store: Kept = new Map();
  const { h } = await ackedJob((clock) => page(store, clock), { acknowledge });
  return { h, store };
}

const asked = (h: Harness) => ({ base: h.session.snapshot.base, overlays: h.session.snapshot.overlays, cut: h.session.snapshot.live.interruptedJob });
const OPEN_QUESTION = { base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] };

it('the record says how the board rested, by the computer\'s clock', async () => {
  const { h, store } = await left();
  const note = store.get(ID) as RestNote;
  expect(note.mpo.z).toBeCloseTo(h.device.snapshot().position[2] as number, 2);
  expect(note.at).toBeGreaterThan(WALL);
  expect(note.up).toBeGreaterThan(30);
});

it('the board ran on and stands still: the next page takes "It hasn\'t moved", and the record goes', async () => {
  const { h, store } = await left();
  const next = await nextPage(h, page(store, h.clock), () => h.run(5000));
  expect(asked(next)).toEqual({ ...OPEN_QUESTION, cut: undefined });
  // Nobody has answered: it is still asked on the page after that.
  const later = await nextPage(next, page(store, h.clock), () => h.run(5000));
  expect(asked(later)).toEqual({ ...OPEN_QUESTION, cut: undefined });
  expect(later.session.request(VERIFY)).toEqual({ allowed: true });
  expect(asked(later)).toEqual({ base: 'IDLE_UNHOMED', overlays: [], cut: undefined });
  expect(count(later).zeros).toEqual({});
  await later.run(100);
  expect(store.size).toBe(0);
});

it.each<[string, (h: Harness) => Promise<void>, object]>([
  // Early reset: let the new uptime exceed the old reading. Late reset: only the order and a completed boot matter.
  ['the board restarted right away', async (h) => { h.device.receive(RESET, false); await h.run(200_000); }, open('restart')],
  ['the board restarted just before', async (h) => { await h.run(5000); h.device.receive(RESET, false); await h.run(5000); }, open('restart')],
  ['the machine was moved 0.01 mm', async (h) => { fromElsewhere(h, 'G91 G0 X0.01'); await h.run(5000); }, {}],
])('%s: only Home or Set position, as before', async (_why, away, zeros) => {
  const { h, store } = await left();
  const next = await nextPage(h, page(store, h.clock), () => away(h));
  expect(asked(next)).toEqual({ ...OPEN_QUESTION, cut: true });
  expect(next.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(count(next).zeros).toEqual(zeros);
  await setPosition(next);
  expect(asked(next)).toMatchObject({ overlays: [], cut: undefined });
});

// Put on, it looks like a restart, as for the open zeros (zeroTabs.test.ts).
it.each([['on by 10 minutes', 600_000, open('restart')], ['back by 10 minutes', -600_000, {}]])('the computer\'s clock was put %s meanwhile: not proven', async (_way, by, zeros) => {
  const { h, store } = await left();
  const next = await nextPage(h, page(store, h.clock, WALL + by), () => h.run(5000));
  expect(asked(next)).toEqual({ ...OPEN_QUESTION, cut: true });
  expect(next.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(count(next).zeros).toEqual(zeros);
});

it('a fault that nobody acknowledged leaves no note', async () => {
  const { h, store } = await left(false);
  expect([...store]).toEqual([[ID, true]]);
  const next = await nextPage(h, page(store, h.clock), () => h.run(5000));
  expect(asked(next)).toEqual({ ...OPEN_QUESTION, cut: true });
});
