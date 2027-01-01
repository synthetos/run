/** Tabs of one browser on one simulated board: each with a session and a clock of its own, the records shared. */
import { expect } from 'vitest';
import { MachineSession, type SessionClock, type SessionState, type ZeroRecord } from '../src/index.ts';
import { EN_APPROVED, JOBS_RELEASE, confirmFor, load } from './jobHarness.ts';
import { FILE, RESET, again, connected } from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { SimTransport, simSource } from './simTransport.ts';

export interface Records { load(): Promise<ReadonlyMap<string, ZeroRecord>>; observe(s: SessionState): void }

export interface Tab extends Harness {
  readonly records: Records;
  open(): Promise<void>;
  close(): Promise<void>;
  /** The press on Start, with a file that moves X, Y and Z in G54. */
  start(): Promise<unknown>;
}

/** A board that is on, and nothing connected to it. Its clock is the computer's too. */
export async function boardOn(): Promise<Harness> {
  const { h } = await connected();
  await h.session.disconnect();
  await h.run(1000);
  return h;
}

/** A page opened now: its clock starts at 0, as in a browser. */
export function tab(board: Harness, recordsOn: (clock: Pick<SessionClock, 'now'>) => Records): Tab {
  const since = board.clock.now();
  const clock: SessionClock = {
    now: () => board.clock.now() - since,
    setTimeout: (callback, ms) => board.clock.setTimeout(callback, ms),
    clearTimeout: (id) => board.clock.clearTimeout(id),
  };
  const session = new MachineSession({ source: simSource(() => new SimTransport(board.endpoint)), clock, manifest: EN_APPROVED, release: { ...JOBS_RELEASE, settings: true } });
  const records = recordsOn(clock);
  session.subscribe(() => records.observe(session.state));
  const h: Harness = { ...board, session };
  return {
    ...h, records,
    async open() { await again(h, { zeroRecords: await records.load() }); expect(session.state.ready).toBe(true); },
    async close() { await session.disconnect(); await h.run(100); },
    async start() { await load(h, FILE); return session.startJob([], confirmFor(h)); },
  };
}

/** The board is switched off and on. */
export async function power(h: Harness): Promise<void> {
  h.device.receive(RESET, false);
  await h.run(3000);
}
