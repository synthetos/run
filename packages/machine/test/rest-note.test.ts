/** What a page keeps of a board at rest after an acknowledged fault, and what the next page makes of it (RL-1). */
import { describe, expect, it } from 'vitest';
import { initialState, restNote, type InterruptedJobs, type RestNote, type SessionState } from '../src/index.ts';
import { runningTimeRead } from '../src/session/positionCount.ts';
import { ackedJob, nextPage, type Records } from './restNoteHarness.ts';
import { ID, REFUSED, RESET, VERIFY, count, fromElsewhere, open } from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';

/** The browser's record for the one board, on the session's own clock. */
class Notes implements Records {
  note: RestNote | null = null;
  async load(): Promise<InterruptedJobs> { return new Map([[ID, this.note]]); }
  observe(s: SessionState): void { this.note ??= restNote(s); }
}

async function left() {
  const notes = new Notes();
  const { h } = await ackedJob(() => notes);
  expect(notes.note).not.toBeNull();
  return { h, notes };
}
const cut = (h: Harness) => h.session.snapshot.live.interruptedJob;

it('found as it was left: the answer is taken, and the job no longer matters', async () => {
  const { h, notes } = await left();
  const next = await nextPage(h, notes, () => h.run(60_000));
  expect(next.session.snapshot).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] });
  expect(cut(next)).toBeUndefined();
  expect(next.session.state.interruptedJobs?.size).toBe(0);
  expect(next.session.request(VERIFY)).toEqual({ allowed: true });
  expect(next.session.snapshot.base).toBe('IDLE_UNHOMED');
});

it.each<[string, (h: Harness) => Promise<void>, object]>([
  ['restarted', async (h) => { await h.run(200_000); h.device.receive(RESET, false); await h.run(5000); }, open('restart')],
  ['moved', async (h) => { fromElsewhere(h, 'G91 G0 X0.01'); await h.run(60_000); }, {}],
])('%s: refused as before', async (_what, away, zeros) => {
  const { h, notes } = await left();
  const next = await nextPage(h, notes, () => away(h));
  expect(cut(next)).toBe(true);
  expect(next.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(count(next).zeros).toEqual(zeros);
});

const initial = initialState();
const MPO = { x: 1, y: 2, z: 3, a: 4 };
const state = ({ live, positionCount, ...patch }: Partial<SessionState> = {}): SessionState => ({
  ...initial, base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], identity: { id: 'v8' }, epoch: 3, reports: { ...initial.reports, phase: 'done' }, ...patch,
  live: { ...initial.live, mpo: MPO, xyzAt: 9, ...live }, positionCount: { ...initial.positionCount, id: 'v8', up: 60, at: 1000, epoch: 3, ...positionCount },
});

describe('a note is made only of a board that was read at rest, with its count proven', () => {
  it('then', () => expect(restNote(state())).toEqual({ up: 60, at: 1000, mpo: MPO }));

  const live = (patch: Partial<SessionState['live']>) => ({ live: { ...initial.live, ...patch } });
  const counted = (patch: Partial<SessionState['positionCount']>) => ({ positionCount: { ...initial.positionCount, ...patch } });
  it.each<[string, Partial<SessionState>]>([
    ['another base', { base: 'HOMING' }],
    ['a fault', { overlays: ['FAULT'] }],
    ['a fault as well', { overlays: ['FAULT', 'UNKNOWN'] }],
    ['nothing open', { overlays: [] }],
    ['the reads still run', { reports: { ...initial.reports, phase: 'seeding' } }],
    ['a move of ours', { motion: {} as NonNullable<SessionState['motion']> }],
    ['a search that was cut off', live({ interruptedHome: ['x'] })],
    ['a job that an earlier page left', live({ interruptedJob: true })],
    ['no running time', counted({ up: undefined })],
    ['no time of it', counted({ at: undefined as unknown as number })],
    ['a count that is not proven', counted({ check: 'pending' })],
    ['a board without an id', { identity: { id: ' ' } }],
  ])('not with %s', (_what, patch) => expect(restNote(state(patch))).toBeNull());
});

describe('the running time of a board that an earlier page saw at rest', () => {
  /** The next page, 100 s after the note, when `{"rt":null}` is answered. */
  function read(up: number | undefined, { note = {}, live = {} }: { note?: Partial<RestNote>; live?: Partial<SessionState['live']> } = {}) {
    let s: SessionState = state({
      live: { ...initial.live, mpo: MPO, interruptedJob: true, ...live }, interruptedJobs: new Map([['v8', { up: 60, at: 1000, mpo: MPO, ...note }]]),
      positionCount: { ...initial.positionCount, id: 'v8', up: undefined, check: 'pending' },
    });
    s = { ...s, positionCount: { zeros: {}, frame: [], switchZeros: {}, id: 'v8', check: 'pending' } };
    runningTimeRead({ get s() { return s; }, set s(next) { s = next; }, set(patch) { s = { ...s, ...patch }; } }, up, 101_000);
    return { cut: s.live.interruptedJob === true, check: s.positionCount.check, zeros: Object.keys(s.positionCount.zeros).length };
  }
  const SAME = { cut: false, check: undefined, zeros: 0 };
  const UNPROVEN = { cut: true, check: 'refused', zeros: 0 };
  const RESTARTED = { cut: true, check: 'refused', zeros: 6 };

  it.each<[string, number | undefined, object]>([
    ['as long as went by', 160, SAME],
    ['2 % and 3 s more', 165, SAME],
    ['more than that', 165.1, UNPROVEN],
    ['2 % and 3 s less', 155, SAME],
    ['less than that, and no proof of a restart', 154.9, UNPROVEN],
    ['the same as then', 60, UNPROVEN],
    ['less than then', 59, RESTARTED],
    ['not answered', undefined, UNPROVEN],
  ])('%s', (_what, up, expected) => expect(read(up)).toEqual(expected));

  it('a board that was on for only a moment then can have restarted right after', () => expect(read(104, { note: { up: 4 } })).toEqual(UNPROVEN));
  it('a running time about to start again at 0 shows nothing', () => expect(read(50, { note: { up: 4_000_001 } })).toEqual(UNPROVEN));

  it.each<[string, Partial<SessionState['live']>, boolean]>([
    ['the last digit of the print', { mpo: { ...MPO, x: 1.001 } }, false],
    ['more than that', { mpo: { ...MPO, x: 1.002 } }, true],
    ['A has turned', { mpo: { ...MPO, a: 5 } }, true],
    ['an axis was not read', { mpo: { x: 1, y: 2, z: 3 } }, true],
    ['the position was not read', { xyzAt: undefined as unknown as number }, true],
  ])('the place: %s', (_what, live, stays) => expect(read(160, { live }).cut).toBe(stays));
});
