/** Shared helpers of the dropped-press tests: a read on the wire that the board never gets, and what was written after it. */
import { expect } from 'vitest';
import { EN_APPROVED, JOBS_RELEASE, runUntil, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** How long a read is waited for (types.ts, readAnswerMs), and a little more. */
export const LOST_MS = 2100;

/** The board does not get the first line `match` accepts, so it never answers it. Every later line arrives. */
export function loseOne(h: Harness, match: (line: string) => boolean): { lost: boolean } {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  const state = { lost: false };
  h.endpoint.hostWrite = (bytes) => {
    if (!state.lost && match(new TextDecoder().decode(bytes).trim())) state.lost = true;
    else send(bytes);
  };
  return state;
}

/** A read by hand that is on the wire, and lost, when this returns. */
export async function lostRead(h: Harness, token = 'sys'): Promise<void> {
  loseOne(h, (line) => line === `{"${token}":null}`);
  expect(h.session.read([token])).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.expected.some((e) => e.token === token && !e.late), 1000, 1)).toBe(true);
}

/** An idle board that another program left in `modes` before Run connected: the model takes the line directly. */
export async function boardIn(modes: string, eeprom: Record<string, number> = {}): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', eeprom },session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const b of new TextEncoder().encode(modes === '' ? '' : `${modes}\n`)) h.device.receive(b, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(3000);
  return h;
}

/** Every line written from index `from` that is not a read: G-code only. */
export function gcode(h: Harness, from = 0): string[] {
  return writes(h).slice(from).map((w) => w.trim()).filter((w) => /^[GMN]/.test(w));
}

/** No press left behind: nothing of it is waiting and the machine is idle again. */
export function expectIdle(h: Harness): void {
  const { motion, base, queue, overlays } = h.session.state;
  expect({ motion, base, queue, overlays }).toEqual({ motion: null, base: 'IDLE_UNHOMED', queue: [], overlays: [] });
}

/** §4.4: the release finished, but motion stays locked until fault recovery. */
export function expectLostMove(h: Harness): void {
  const { motion, base, queue, overlays, fault } = h.session.state;
  expect({ motion, base, queue, overlays }).toEqual({ motion: null, base: 'IDLE_UNHOMED', queue: [], overlays: ['FAULT'] });
  expect(fault?.cause).toBe('stopNotConfirmed');
  expect(h.session.snapshot.notices.motion?.kind).toBe('failed');
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 }).allowed).toBe(false);
}
