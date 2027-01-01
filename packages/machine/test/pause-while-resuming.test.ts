/**
 * Pause and Stop job at every moment of a Resume. Found in review, 2026-12-31 (RCA-6): a Pause pressed while a job went
 * back after a tool change, with the machine at rest at that moment, held nothing: the spindle started and the whole
 * file ran. A pause is kept until Resume, wherever it lands (SAFETY §4.4a).
 */
import { describe, expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { jobHarness, jobLines, runUntil, start, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const phase = (h: Harness) => h.session.snapshot.job?.phase;
const RESUME: SessionIntent = { intent: 'resume', spindleRestart: true };
const file = (stop: string) => ['G21 G90', 'M3 S1000', 'M8', 'G1 X2 F600', stop, 'G1 X1', 'G1 X0', 'M5', 'M9', 'M30'].join('\n');
/** A line that moves, or that starts the spindle or the coolant. */
const STARTS = /^(?:N\d|G53|G28|M[3478]\b)|^~$/;

async function stopped(line: string, at: string, breakpoints: readonly number[] = []): Promise<Harness> {
  const h = await jobHarness({ rxm: 1, device: { feedLimit: true, jobFlag: true } });
  await start(h, file(line), breakpoints);
  expect(await runUntil(h, () => phase(h) === at, 20_000)).toBe(true);
  await h.run(300);
  return h;
}

async function change(jog: boolean): Promise<Harness> {
  const h = await stopped('T1 M6', 'toolChange');
  if (!jog) return h;
  expect(h.session.request({ intent: 'jog', axes: { z: 1, x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
  await h.run(2500);
  return h;
}

const PLACES: Readonly<Record<string, () => Promise<Harness>>> = {
  'a tool change': () => change(false),
  'a tool change, after a jog': () => change(true),
  'a breakpoint': () => stopped('G1 X3', 'breakpoint', [5]),
  'an M0': () => stopped('M0', 'programStop'),
  'a pause': async () => {
    const h = await stopped('G1 X30', 'running');
    h.session.feedhold();
    expect(await runUntil(h, () => phase(h) === 'paused', 5000)).toBe(true);
    await h.run(300);
    return h;
  },
};

/** Resume pressed, then the other button `ms` later. Null when the job was already running freely by then. */
async function pressedAfter(place: string, ms: number, intent: 'feedhold' | 'stopJob'): Promise<{ h: Harness; from: number } | null> {
  const h = await (PLACES[place] as () => Promise<Harness>)();
  expect(h.session.request(RESUME)).toEqual({ allowed: true });
  await h.run(ms);
  if (ms > 200 && phase(h) !== 'resuming') return null;
  const from = writes(h).length;
  expect(intent === 'feedhold' ? h.session.feedhold() : h.session.stopJob()).toEqual({ allowed: true });
  await h.run(0);
  expect(writes(h)[from]).toBe('!');
  return { h, from };
}

const started = (h: Harness, from: number) => writes(h).slice(from).filter((w) => STARTS.test(w));

async function pauseFault(h: Harness, from: number): Promise<string | null> {
  await h.run(1500);
  const at = h.device.snapshot();
  if (started(h, from).length > 0) return `sent after the Pause: ${started(h, from).join(' ; ')}`;
  if (phase(h) !== 'paused' || h.session.state.base !== 'HELD' || at.velocity !== 0) return `${String(phase(h))} ${h.session.state.base} at ${at.velocity}`;
  const again = h.session.request({ intent: 'resume' });
  if (!again.allowed) return `Resume refused: ${again.reason}`;
  if (!(await runUntil(h, () => phase(h) === 'done', 20_000))) return `not finished: ${String(phase(h))} ${h.session.snapshot.job?.message ?? ''}`;
  const lines = jobLines(h).map((l) => l.split(' ')[0]);
  if (new Set(lines).size !== lines.length || lines.length !== h.session.snapshot.job?.total) return `lines sent: ${lines.join(' ')}`;
  const { position } = h.device.snapshot();
  return position[0] === 0 && position[1] === 0 ? null : `ended at ${position.join()}`;
}

async function stopFault(h: Harness, from: number): Promise<string | null> {
  await h.run(3000);
  const at = h.device.snapshot();
  if (started(h, from).length > 0) return `sent after the Stop: ${started(h, from).join(' ; ')}`;
  if (phase(h) !== 'stopped' || h.session.state.motion !== null || at.velocity !== 0) return `${String(phase(h))} at ${at.velocity}`;
  return at.spindle === 'off' && !at.coolant.flood ? null : `${at.spindle}, flood ${String(at.coolant.flood)}`;
}

/** The board gets the line `match` picks, but its answer reads as `answer` (null: it is lost). */
function answerAs(h: Harness, match: RegExp, answer: string | null): void {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  let done = false;
  h.endpoint.hostWrite = (bytes) => {
    const line = new TextDecoder().decode(bytes).trim();
    if (done || !match.test(line)) return send(bytes);
    done = true;
    if (answer !== null) send(new TextEncoder().encode(`${answer}\n`));
  };
}

/** The answer to a line of the way back is owed. */
const owed = (h: Harness, line: RegExp) => h.session.state.expected.some((e) => line.test(e.line ?? ''));

describe('a line of the way back that goes wrong after a Pause', () => {
  it.each([/^G53 G0 Z/, /^M3/])('%s is lost: paused all the same, and Resume sends it again', async (line) => {
    const h = await change(true);
    answerAs(h, line, null);
    expect(h.session.request(RESUME)).toEqual({ allowed: true });
    expect(await runUntil(h, () => owed(h, line), 3000, 0.1)).toBe(true);
    h.session.feedhold();
    expect(await runUntil(h, () => phase(h) === 'paused', 6000)).toBe(true);
    const from = writes(h).length;
    expect(await runUntil(h, () => h.session.request({ intent: 'resume' }).allowed, 3000, 100)).toBe(true);
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
    expect(writes(h).slice(from).filter((w) => line.test(w))).toHaveLength(1);
  });

  it('is refused: back to the card, with the spindle and the coolant off, and Resume starts the way back anew', async () => {
    const h = await change(true);
    answerAs(h, /^M3/, 'M99');
    h.session.request(RESUME);
    expect(await runUntil(h, () => owed(h, /^M3/), 3000, 0.1)).toBe(true);
    h.session.feedhold();
    expect(await runUntil(h, () => phase(h) === 'toolChange', 6000)).toBe(true);
    expect(h.session.state).toMatchObject({ base: 'PROGRAM_PAUSED', job: { resumeSteps: [] } });
    expect(h.device.snapshot().spindle).toBe('off');
    await h.run(500);
    expect(h.session.request(RESUME)).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
  });
});

it('the first line of the way back still waits behind a read: it is not sent after the Pause', async () => {
  const h = await change(true);
  const from = writes(h).length;
  expect(h.session.read(['sys'])).toEqual({ allowed: true });
  expect(h.session.request(RESUME)).toEqual({ allowed: true });
  expect(h.session.state.queue.some((q) => q.intent === 'resume')).toBe(true);
  h.session.feedhold();
  expect(await runUntil(h, () => phase(h) === 'paused', 3000)).toBe(true);
  expect(writes(h).slice(from).filter((w) => /^[GMN]/.test(w))).toEqual([]);
  expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
});

it('Pause while a move of the way back is not answered yet: `!` again as soon as it is', async () => {
  const h = await change(true);
  h.session.request(RESUME);
  expect(await runUntil(h, () => owed(h, /^G53 G0 Z/), 3000, 0.1)).toBe(true);
  const from = writes(h).length;
  h.session.feedhold();
  expect(await runUntil(h, () => !owed(h, /^G53 G0 Z/), 1000, 0.1)).toBe(true);
  await h.run(0);
  expect(writes(h).slice(from, from + 2)).toEqual(['!', '!']);
  expect(await runUntil(h, () => phase(h) === 'paused', 3000)).toBe(true);
});

it('Pause, Resume and Pause again on the way back: each is kept', async () => {
  const h = await change(true);
  expect(h.session.request(RESUME)).toEqual({ allowed: true });
  for (let i = 0; i < 3; i++) {
    h.session.feedhold();
    h.session.feedhold();
    expect(await runUntil(h, () => phase(h) === 'paused', 3000)).toBe(true);
    expect(h.session.snapshot).toMatchObject({ base: 'HELD', job: { message: 'Paused' }, notices: { motion: { kind: 'paused' } } });
    expect(h.device.snapshot().spindle).toBe('off');
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    // At rest has to be shown anew before the next line goes out: what the pause had seen does not count.
    expect(h.session.state.job).toMatchObject({ phase: 'resuming', confirmed: 0 });
    await h.run(60);
  }
  expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
});

/** Fine steps where lines go out close together, then coarser over the drive back. */
const moment = (n: number) => (n < 60 ? n * 5 : 300 + (n - 60) * 25);

/** The moments are shared out over three tests: in one, a slow machine reached the time limit. */
const SHARES = 3;

describe.each(Object.keys(PLACES))('Resume from %s', (place) => {
  describe.each([['Pause', 'feedhold', pauseFault], ['Stop job', 'stopJob', stopFault]] as const)('%s', (_, intent, fault) => {
    it.each(Array.from({ length: SHARES }, (__, share) => share))('holds at every moment of it, share %i', async (share) => {
      const faults: string[] = [];
      let n = share;
      for (let run = await pressedAfter(place, moment(n), intent); run !== null; run = await pressedAfter(place, moment(n), intent)) {
        const found = await fault(run.h, run.from);
        if (found !== null) faults.push(`${moment(n)} ms: ${found}`);
        n += SHARES;
      }
      expect(moment(n)).toBeGreaterThan(200);
      expect(faults).toEqual([]);
    }, 60_000);
  });
});
