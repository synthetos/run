import { expect, it } from 'vitest';
import { initialState, type SessionState } from '@synthetos/machine';
import { JobRecords } from '../src/machine-worker/jobRecords.ts';

const initial = initialState();
const board = (patch: Partial<SessionState> = {}, id = 'v8'): SessionState => ({ ...initial, base: 'IDLE_HOMED', identity: { id }, ...patch });
const job = (phase: string, endedAt: number | null = null) => ({ phase, startedAt: 1, endedAt }) as unknown as SessionState['job'];
const running = board({ base: 'RUNNING', job: job('running') });

it('keeps the record of a job through a lost link, a reload and another board', async () => {
  const store = new Set<string>();
  const worker = new JobRecords(store);
  worker.observe(board({ job: job('checking') }));
  expect((await worker.load()).size).toBe(0);
  worker.observe(running);
  worker.observe(board({ base: 'NOT_CONNECTED', overlays: ['LOST'], job: job('failed', 9) }));
  worker.observe({ ...initial });
  const reload = new JobRecords(store);
  expect([...await reload.load()]).toEqual(['v8']);
  reload.observe(board({}, 'other'));
  reload.observe(board({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'], live: { ...initial.live, interruptedJob: true } }));
  expect([...await new JobRecords(store).load()]).toEqual(['v8']);
  reload.observe(board());
  expect((await new JobRecords(store).load()).size).toBe(0);
});

it('drops the record when the job ends with the link up', async () => {
  const store = new Set<string>();
  const worker = new JobRecords(store);
  worker.observe(running);
  worker.observe(board({ job: job('done', 9) }));
  expect((await worker.load()).size).toBe(0);
});

it('a failed write does not lose the record in this worker', async () => {
  const store = new Set<string>();
  store.add = () => { throw new Error('quota'); };
  const worker = new JobRecords(store);
  worker.observe(running);
  expect([...await worker.load()]).toEqual(['v8']);
});
