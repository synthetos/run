/** A board whose job has just ended, and the presses that wait for its zero (press-after-job.test.ts). */
import { expect } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { JOBS_RELEASE_NO_FI, confirmFor, runUntil, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED } from './probeHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const fb = 450.07;
const EEPROM = { __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60, aam: 3 };
export const JOB = 'G21 G90\nG0 X5\nG1 X10 F800\nM30';

export const waiting = (h: Harness) => h.session.snapshot.connectionReads !== null;
export const positioned = (h: Harness) => h.session.state.live.xyzAt !== undefined;
const isRead = (w: string) => w.endsWith(':null}') || w.length < 2;

/** A board whose answers take 15 ms longer, as through a USB adapter, with its job running. */
export async function running(text: string): Promise<Harness> {
  const h = harness('en', {
    // A copy: the board writes a G10 into it.
    device: { start: 'ready', rxm: 0, build: { ...BUILD_450_02, fb }, eeprom: { ...EEPROM } },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map((b) => ({ ...b, fb })) }, release: JOBS_RELEASE_NO_FI },
    faults: { faults: [{ kind: 'latency', direction: 'toHost', fromMs: 0, toMs: 1e9, extraMs: 15 }] } as never,
  });
  void h.session.connect(PORT);
  await h.run(4000);
  expect(h.session.loadJob({ name: 'part.nc', text })).toEqual({ allowed: true });
  await runUntil(h, () => h.session.state.job?.phase === 'ready');
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  return h;
}

/** The moment its job has ended. */
export async function ended(text = JOB): Promise<Harness> {
  const h = await running(text);
  expect(await runUntil(h, () => h.session.state.job?.phase === 'done' && h.session.state.base.startsWith('IDLE_'), 60_000, 1)).toBe(true);
  return h;
}

/** The unit last read (0 is inches) and G55's X and Y as the board printed them. */
export function inInches(h: Harness): unknown[] {
  const { unit, g55 } = h.session.state.values;
  const { x, y } = g55?.value as { x: number; y: number };
  return [unit?.value, x, y];
}

/** How long until the first line that is not a read goes out, in ms. */
export async function firstLine(h: Harness): Promise<number> {
  const from = writes(h).length;
  let ms = 0;
  while (ms < 1000 && writes(h).slice(from).every(isRead)) { await h.run(1); ms++; }
  return ms;
}

/** Pressed again every ms until it is taken; how often it was refused. Nothing moves for a refusal. */
export async function refusals(h: Harness, request: SessionIntent): Promise<number> {
  for (let refused = 0; ; refused += 1) {
    const wait = waiting(h);
    const decision = h.session.request(request);
    if (decision.allowed) return refused;
    if (wait) expect(decision).toMatchObject({ reason: 'Wait a moment.', remedy: '' });
    else expect(positioned(h)).toBe(false);
    expect(h.session.state.motion).toBeNull();
    expect(refused).toBeLessThan(150);
    await h.run(1);
  }
}

/** From now on the board gets none of these reads. */
export function deafTo(h: Harness, token: string): { heard: () => void } {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (new TextDecoder().decode(bytes).trim() !== `{"${token}":null}`) send(bytes); };
  return { heard: () => { h.endpoint.hostWrite = send; } };
}
export const asked = (h: Harness, from: number, token: string) => writes(h).slice(from).filter((w) => w === `{"${token}":null}`).length;
