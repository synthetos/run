/** What a page keeps of a board for the next one is timed by the same clock as its session. */
import { expect, it, vi } from 'vitest';
import type { SessionClock } from '@synthetos/machine';
import { MachineWorkerCore } from '../src/machine-worker/hostCore.ts';
import { workspaceRole } from '../src/machine-worker/workspaceRole.ts';

/** The clocks the two stores were made with. The stores are the real ones. */
const { clocks, watched } = vi.hoisted(() => {
  const seen: unknown[] = [];
  const watch = <T extends object>(store: T): T => new Proxy(store, {
    construct: (made, args, self) => { seen.push(args[1]); return Reflect.construct(made as never, args, self) as object; },
  });
  return { clocks: seen, watched: watch };
});

vi.mock('../src/machine-worker/jobRecords.ts', async (load) => ({ JobRecords: watched((await load<typeof import('../src/machine-worker/jobRecords.ts')>()).JobRecords) }));
vi.mock('../src/machine-worker/zeroRecords.ts', async (load) => ({ ZeroRecords: watched((await load<typeof import('../src/machine-worker/zeroRecords.ts')>()).ZeroRecords) }));

it('the records of jobs and of zeros go by the clock of the session', () => {
  const clock: SessionClock = { now: () => 7, setTimeout: () => 0, clearTimeout: () => undefined };
  new MachineWorkerCore(workspaceRole, { kind: 'serial', request: async () => null }, clock, { userAgent: 'X11 Linux x86_64' });
  expect(clocks).toEqual([clock, clock]);
  expect(clocks.every((used) => used === clock)).toBe(true);
});
