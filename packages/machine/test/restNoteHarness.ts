/** Pages that come and go on one simulated board, each with a session and a job record of its own (RL-1). */
import { expect } from 'vitest';
import { MachineSession, type InterruptedJobs, type RestNote, type SessionState } from '../src/index.ts';
import { EN_APPROVED, JOBS_RELEASE } from './jobHarness.ts';
import { acknowledged, again, connected, cutting } from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { SimTransport, simSource } from './simTransport.ts';

/** What the browser keeps: `true` for a job that was not seen to end. */
export type Kept = Map<string, RestNote | true>;

export interface Records { load(): Promise<InterruptedJobs>; observe(s: SessionState): void }

const leave = new WeakMap<MachineSession, () => void>();

function observed(session: MachineSession, records: Records): void {
  leave.set(session, session.subscribe(() => records.observe(session.state)));
}

/** A job is cut off by a silence of the board, and its fault is acknowledged, or not. */
export async function ackedJob(recordsOn: (clock: Harness['clock']) => Records, { acknowledge = true } = {}): Promise<{ readonly h: Harness }> {
  const { h, mute } = await connected();
  observed(h.session, recordsOn(h.clock));
  await h.run(30_000);
  await cutting(h);
  mute(true);
  await h.run(12_000);
  mute(false);
  expect(h.session.snapshot.overlays).toContain('FAULT');
  if (acknowledge) await acknowledged(h);
  return { h };
}

/** The page goes without a word; `away` passes on the board, and a new page with nothing but the records connects to it. */
export async function nextPage(h: Harness, records: Records, away: () => Promise<void>): Promise<Harness> {
  leave.get(h.session)?.();
  h.endpoint.disconnect();
  await away();
  h.endpoint.reconnect();
  await h.run(100);
  const session = new MachineSession({ source: simSource(() => new SimTransport(h.endpoint)), clock: h.clock, manifest: EN_APPROVED, release: { ...JOBS_RELEASE, settings: true } });
  const next: Harness = { ...h, session };
  const interruptedJobs = await records.load();
  observed(session, records);
  await again(next, { unknown: true, interruptedJobs });
  return next;
}
