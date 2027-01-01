/** Tabs of one browser on one simulated board: each with a session and a clock of its own, the records shared. */
import { expect } from 'vitest';
import { MachineSession, type SessionClock, type SessionState, type ZeroRecord } from '../src/index.ts';
import { EN_APPROVED, JOBS_RELEASE, confirmFor, load } from './jobHarness.ts';
import { FILE, RESET, again, connected, fromElsewhere } from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { SimTransport, flush, simSource } from './simTransport.ts';

export interface Records { load(): Promise<ReadonlyMap<string, ZeroRecord>>; observe(s: SessionState): void }

export interface Tab extends Harness {
  readonly records: Records;
  open(): Promise<void>;
  close(): Promise<void>;
  /** The press on Start, with a file that moves X, Y and Z in G54. */
  start(): Promise<unknown>;
}

/** A board for several tabs. Its own `run` is for the time when no page is connected, `runPage` for the other. */
export interface SharedBoard extends Harness { readonly runPage: Harness['run'] }

/**
 * A board that is on, and nothing connected to it. Its clock is the computer's too. While no page is connected nothing
 * waits for a promise, so its hours pass in one step of the clock. The heartbeat the last page asked for is off for that
 * time: nobody hears those lines, and each connection asks for it again.
 */
export async function boardOn(): Promise<SharedBoard> {
  const { h } = await connected();
  await h.session.disconnect();
  await h.run(1000);
  const run = async (ms: number): Promise<void> => {
    await flush();
    if (ms >= 60_000) fromElsewhere(h, '{"rt":{"hb":0}}');
    h.clock.advance(ms);
    await flush();
  };
  return { ...h, run, runPage: h.run };
}

/** A page opened now: its clock starts at 0, as in a browser. */
export function tab(board: SharedBoard,recordsOn: (clock: Pick<SessionClock, 'now'>) => Records): Tab {
  const since = board.clock.now();
  const clock: SessionClock = {
    now: () => board.clock.now() - since,
    setTimeout: (callback, ms) => board.clock.setTimeout(callback, ms),
    clearTimeout: (id) => board.clock.clearTimeout(id),
  };
  const session = new MachineSession({ source: simSource(() => new SimTransport(board.endpoint)), clock, manifest: EN_APPROVED, release: { ...JOBS_RELEASE, settings: true } });
  const records = recordsOn(clock);
  session.subscribe(() => records.observe(session.state));
  const h: Harness = { ...board, session, run: board.runPage };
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
