import { expect, it } from 'vitest';
import { initialState, type RestNote, type SessionState } from '@synthetos/machine';
import { JobRecords } from '../src/machine-worker/jobRecords.ts';
import { jobHarness, jobLines, runUntil, start, zigzag } from '../../../packages/machine/test/jobHarness.ts';

const initial = initialState();
const board = (patch: Partial<SessionState> = {}, id = 'v8'): SessionState => ({ ...initial, base: 'IDLE_HOMED', identity: { id }, ...patch });
const job = (phase: string, endedAt: number | null = null) => ({ phase, startedAt: 1, endedAt }) as unknown as SessionState['job'];
const running = board({ base: 'RUNNING', job: job('running') });

it('keeps the record of a job through a lost link, a reload and another board', async () => {
  const store = new Map<string, true | RestNote>();
  const worker = new JobRecords(store);
  worker.observe(board({ job: job('checking') }));
  expect((await worker.load()).size).toBe(0);
  worker.observe(running);
  worker.observe(board({ base: 'NOT_CONNECTED', overlays: ['LOST'], job: job('failed', 9) }));
  worker.observe({ ...initial });
  const reload = new JobRecords(store);
  expect([...await reload.load()]).toEqual([['v8', null]]);
  reload.observe(board({}, 'other'));
  reload.observe(board({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], live: { ...initial.live, interruptedJob: true } }));
  expect([...await new JobRecords(store).load()]).toEqual([['v8', null]]);
  reload.observe(board());
  expect((await new JobRecords(store).load()).size).toBe(0);
});

it('keeps the record when the firmware page clears UNKNOWN: the cut-off job is still open', async () => {
  const store = new Map([['v8', true as const]]);
  const worker = new JobRecords(store);
  await worker.load();
  worker.observe(board({ base: 'IDLE_UNHOMED', live: { ...initial.live, interruptedJob: true } }));
  expect([...await new JobRecords(store).load()]).toEqual([['v8', null]]);
});

it('the record of a Start stays while the board is still idle and waits for it', async () => {
  const store = new Map<string, true | RestNote>();
  const worker = new JobRecords(store);
  const stored = worker.expect('v8');
  worker.observe(board());
  await stored;
  expect([...await worker.load()]).toEqual([['v8', null]]);
  worker.decided(board(), false);
  expect((await worker.load()).size).toBe(0);
});

it('drops the record when the job ends with the link up', async () => {
  const store = new Map<string, true | RestNote>();
  const worker = new JobRecords(store);
  worker.observe(running);
  worker.observe(board({ job: job('done', 9) }));
  expect((await worker.load()).size).toBe(0);
});

/** A real session on the simulated board, with the records fed as the worker feeds them. */
async function recorded(file: string) {
  const store = new Map<string, true | RestNote>();
  const records = new JobRecords(store);
  const h = await jobHarness();
  h.session.subscribe(() => records.observe(h.session.state));
  await start(h, file);
  return { h, store, id: h.session.state.identity?.id ?? '' };
}

it('the record is there as soon as the first line of the file is sent', async () => {
  const { h, store, id } = await recorded(zigzag(50));
  expect(await runUntil(h, () => jobLines(h).length > 0, 30_000, 1)).toBe(true);
  expect(h.session.snapshot.job?.acked).toBeLessThanOrEqual(1);
  // A reload here finds it.
  expect([...await new JobRecords(store).load()]).toEqual([[id, null]]);
});

it('a job that ends by itself, or by Stop job, removes the record', async () => {
  const done = await recorded(zigzag(4));
  expect(await runUntil(done.h, () => done.h.session.snapshot.job?.phase === 'done')).toBe(true);
  await done.h.run(2000);
  expect(done.store.size).toBe(0);
  const stopped = await recorded(zigzag(200));
  expect(await runUntil(stopped.h, () => (stopped.h.session.snapshot.job?.acked ?? 0) > 10)).toBe(true);
  expect([...stopped.store]).toEqual([[stopped.id, true]]);
  expect(stopped.h.session.stopJob().allowed).toBe(true);
  await stopped.h.run(5000);
  expect(stopped.store.size).toBe(0);
});

it('a job ended by an alarm keeps the record until the board is idle again', async () => {
  const store = new Map<string, true | RestNote>();
  const worker = new JobRecords(store);
  worker.observe(running);
  worker.observe(board({ base: 'ALARM', job: job('failed', 9) }));
  expect([...await worker.load()]).toEqual([['v8', null]]);
  worker.observe(board({ base: 'IDLE_UNHOMED', job: job('failed', 9) }));
  expect((await worker.load()).size).toBe(0);
});

it('storage that was cleared, or refused the write, leaves no record after a reload', async () => {
  const store = new Map<string, true | RestNote>();
  const worker = new JobRecords(store);
  worker.observe(running);
  await worker.load();
  store.clear();
  expect((await new JobRecords(store).load()).size).toBe(0);
  store.set =() => { throw new Error('quota'); };
  new JobRecords(store).observe(running);
  expect((await new JobRecords(store).load()).size).toBe(0);
});

const CLOCKS = [{ now: () => 5000 }, () => 905_000] as const;
const NOTE: RestNote = { up: 60, at: 901_000, mpo: { x: 1, y: 2, z: 3 } };

it('a note goes to Connect by this worker\'s clock, and one that is damaged is a record without a note', async () => {
  const damaged = [1, null, {}, { ...NOTE, up: '60' }, { ...NOTE, at: undefined }, { ...NOTE, mpo: null }] as unknown as RestNote[];
  const store = new Map<string, true | RestNote>([['v8', NOTE], ...damaged.map((value, n) => [`v${n}`, value] as const)]);
  const notes = await new JobRecords(store, ...CLOCKS).load();
  expect(notes.get('v8')).toEqual({ ...NOTE, at: 1000 });
  expect(damaged.map((_, n) => notes.get(`v${n}`))).toEqual(damaged.map(() => null));
});

it('a job started since takes the note away, in this worker and in another tab', async () => {
  const store = new Map<string, true | RestNote>([['v8', NOTE]]);
  const worker = new JobRecords(store, ...CLOCKS);
  await worker.load();
  const other = new JobRecords(store, ...CLOCKS);
  await other.load();
  other.observe(running);
  expect([...await other.load()]).toEqual([['v8', null]]);
  expect([...await worker.load()]).toEqual([['v8', null]]);
  store.set('v8', NOTE);
  expect([...await worker.load()]).toEqual([['v8', null]]);
});

it('a failed write does not lose the record in this worker', async () => {
  const store = new Map<string, true | RestNote>();
  store.set =() => { throw new Error('quota'); };
  const worker = new JobRecords(store);
  worker.observe(running);
  expect([...await worker.load()]).toEqual([['v8', null]]);
});
