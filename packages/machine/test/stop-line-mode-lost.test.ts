/**
 * Stop job while `{"rxm":1}` is on its way and its answer never comes (review, 2026-12-31, SP-R5). The board is in line
 * mode then, and its next answer carries the new footer: a FAULT (SAFETY §4.2), with or without a stop. It ended the
 * stop, so no M5 and no M9 went out, and nothing said that the spindle may still be on. Now the stop goes on under it.
 */
import { STOP_TEXT } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import { stopGoesOn, stopLeftOpen } from '../src/session/faultStop.ts';
import { EN_APPROVED, JOBS_RELEASE, jobLines, runUntil, start, writes, zigzag } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
const WRITE = '{"rxm":1}';
const BANNER = '{"r":{"fv":0.97,"fb":450.01,"hp":1,"hv":8,"id":"X","msg":"SYSTEM READY"},"f":[1,0,0]}';
const outputs = (h: Harness, from: number) => writes(h).slice(from).filter((w) => /^M\d/.test(w));
const FOOTER = { fault: { cause: 'footerRevisionChanged', kind: 'integrity' } };

/** A line from the board, as Run receives it: itself, another one, or none. */
type Wire = Harness & { swap: (line: string) => string | null; say: (line: string) => void };

function wired(h: Harness): Wire {
  const listen = h.endpoint.onHostData.bind(h.endpoint);
  const wire: Wire = { ...h, swap: (line) => line, say: () => {} };
  h.endpoint.onHostData = (receive) => {
    let rest = '';
    wire.say = (line) => receive(new TextEncoder().encode(`${line}\n`));
    return listen((bytes) => {
      const lines = (rest + new TextDecoder().decode(bytes)).split('\n');
      rest = lines.pop() as string;
      for (const line of lines) {
        const as = wire.swap(line);
        if (as !== null) wire.say(as);
      }
    });
  };
  return wire;
}

/** An idle board in character mode, with the spindle and the coolant on, as a job is started on it. */
async function turning(change: (h: Wire) => void): Promise<Wire> {
  const h = wired(harness('en', { device: { start: 'ready', rxm: 0 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } }));
  for (const b of new TextEncoder().encode('M3 S1000\nM8\n')) h.device.receive(b, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(3000);
  change(h);
  await start(h, 'G90 G17\nG1 X20 F600\nG1 X0\nM30');
  expect(await runUntil(h, () => h.session.state.expected.some((e) => e.purpose === 'lineMode' && e.value === 1), 5000, 0.2)).toBe(true);
  return h;
}

/** The board takes the write; `text` comes in place of its answer. */
function answerInstead(h: Wire, text: string | null): void {
  let done = false;
  h.swap = (line) => {
    if (done || !line.startsWith('{"r":{"rxm":1}')) return line;
    done = true;
    return text;
  };
}
const answerLost = (h: Wire) => answerInstead(h, null);
const answerDamaged = (h: Wire) => answerInstead(h, '{"r":{"rxm":1},"f":[3,0,');
function lineLost(h: Wire): void {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (new TextDecoder().decode(bytes).trim() !== WRITE) send(bytes); };
}

const ended = (h: Harness) => h.session.state.motion === null && h.session.state.job?.stopping === false;
const latched = (h: Harness) => h.session.state.fault !== null;

describe.each([['lost', answerLost], ['damaged', answerDamaged]] as const)('the answer to the line-mode write is %s', (_, change) => {
  it.each(['stopJob', 'spindleOffNow'] as const)('%s: the FAULT latches, says the outputs may be on, and the stop goes on to M5 and M9 under it', async (intent) => {
    const h = await turning(change);
    const from = writes(h).length;
    expect(h.session[intent]()).toEqual({ allowed: true });
    expect(await runUntil(h, () => latched(h), 5000, 1)).toBe(true);
    expect(outputs(h, from)).toEqual([]);
    expect(h.session.state).toMatchObject({ ...FOOTER, notices: { adviseEstop: true, motion: { kind: 'failed', text: MAY_BE_ON, outputsPending: true } } });
    // The words stay until M5 and M9 are both answered.
    expect(await runUntil(h, () => { if (!ended(h)) expect(h.session.state.notices.motion?.text).toBe(MAY_BE_ON); return ended(h); }, 1500, 1)).toBe(true);
    expect(outputs(h, from)).toEqual(['M5', 'M9']);
    expect(h.device.snapshot()).toMatchObject({ spindle: 'off', coolant: { flood: false } });
    expect(h.session.state).toMatchObject({ ...FOOTER, notices: { motion: { text: STOP_TEXT.stopped } }, job: { phase: 'failed' } });
    expect(h.session.state.job?.message).toMatch(/^The job ended\. the footer revision changed .*Stop/);
    expect(h.session.state.overlays).toContain('FAULT');
    const { length } = writes(h);
    await h.run(4000);
    expect(writes(h).slice(length).filter((w) => !/^\{"\w+":null\}$/.test(w))).toEqual([]);
    expect(jobLines(h, from)).toEqual([]);
  });

  it('without a stop: the same FAULT, and Run sends nothing after it', async () => {
    const h = await turning(change);
    const from = writes(h).length;
    expect(await runUntil(h, () => latched(h), 5000, 1)).toBe(true);
    expect(h.session.state).toMatchObject({ ...FOOTER, motion: null, job: { phase: 'failed' } });
    const { length } = writes(h);
    await h.run(4000);
    expect(writes(h).slice(length)).toEqual([]);
    expect(outputs(h, from)).toEqual([]);
    expect(h.session.state).toMatchObject({ ...FOOTER, motion: null });
  });
});

describe('the line-mode write itself is lost', () => {
  it.each(['stopJob', 'spindleOffNow'] as const)('%s: no FAULT, and M5 and M9 go out', async (intent) => {
    const h = await turning(lineLost);
    const from = writes(h).length;
    expect(h.session[intent]()).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000)).toBe(true);
    expect(outputs(h, from)).toEqual(['M5', 'M9']);
    expect(h.session.state.fault).toBeNull();
  });

  it('without a stop: the job does not start, no FAULT', async () => {
    const h = await turning(lineLost);
    const from = writes(h).length;
    await h.run(6000);
    expect(h.session.state).toMatchObject({ fault: null, job: { phase: 'failed' } });
    expect(outputs(h, from)).toEqual([]);
  });
});

it('the board resets during a stop, with its banner: only the words, nothing of the stop is sent any more', async () => {
  const h = await turning(() => {});
  h.session.stopJob();
  h.say(BANNER);
  expect(await runUntil(h, () => latched(h), 100, 1)).toBe(true);
  const { length } = writes(h);
  expect(h.session.state).toMatchObject({ fault: { cause: 'bannerAfterReady' }, motion: null, job: { stopping: false } });
  expect(h.session.state.notices).toMatchObject({ adviseEstop: true, motion: { kind: 'failed', text: MAY_BE_ON, outputsPending: true } });
  await h.run(4000);
  expect(outputs(h, length)).toEqual([]);
});

it('the board resets while the stop goes on under the FAULT: it ends there', async () => {
  const h = await turning(answerLost);
  const from = writes(h).length;
  h.session.stopJob();
  expect(await runUntil(h, () => latched(h), 5000, 1)).toBe(true);
  h.say(BANNER);
  expect(await runUntil(h, () => h.session.state.motion === null, 100, 1)).toBe(true);
  expect(h.session.state.notices.motion?.text).toBe(MAY_BE_ON);
  await h.run(4000);
  expect(outputs(h, from)).toEqual([]);
});

it('the board falls silent under the FAULT: no M5, and the words stay', async () => {
  const h = await turning(answerLost);
  const from = writes(h).length;
  h.session.stopJob();
  expect(await runUntil(h, () => latched(h), 5000, 1)).toBe(true);
  h.swap = () => null;
  await h.run(9000);
  expect(outputs(h, from)).toEqual([]);
  expect(h.session.state).toMatchObject({ motion: null, notices: { adviseEstop: true } });
});

/** From here on every answer of the board carries footer revision `rev`. */
function footerNow(h: Wire, rev: number): void {
  h.swap = (line) => line.replace(/"f":\[\d,/, `"f":[${rev},`);
}

async function cutting(): Promise<Wire> {
  const h = wired(harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } }));
  void h.session.connect(PORT);
  await h.run(3000);
  await start(h, `M3 S1000\n${zigzag(60)}`);
  expect(await runUntil(h, () => h.device.snapshot().velocity > 0, 20_000)).toBe(true);
  return h;
}

it('the footer changes in the middle of a stop, twice: the second FAULT ends the stop', async () => {
  const h = await cutting();
  const from = writes(h).length;
  h.session.stopJob();
  footerNow(h, 2);
  expect(await runUntil(h, () => h.session.state.motion?.footer === 2, 2000, 1)).toBe(true);
  footerNow(h, 1);
  expect(await runUntil(h, () => h.session.state.motion === null, 2000, 1)).toBe(true);
  await h.run(4000);
  expect(outputs(h, from)).toEqual([]);
  expect(h.session.state.notices).toMatchObject({ adviseEstop: true, motion: { text: MAY_BE_ON } });
});

it.each(['no press', 'pressed after it'] as const)('a job runs and the footer changes, %s: the full stop reaches M5 and M9', async (press) => {
  const h = await cutting();
  const from = writes(h).length;
  footerNow(h, 2);
  h.session.read(['stat']);
  expect(await runUntil(h, () => latched(h), 3000, 1)).toBe(true);
  if (press !== 'no press') expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => ended(h), 5000, 1)).toBe(true);
  expect(outputs(h, from)).toEqual(['M5', 'M9']);
  expect(h.device.snapshot()).toMatchObject({ spindle: 'off', velocity: 0 });
  expect(h.session.state).toMatchObject(FOOTER);
});

it('Spindle off and Stop job with no job, the footer changes: the stop goes on', async () => {
  const h = await cutting();
  h.session.stopJob();
  expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000)).toBe(true);
  await h.run(3000);
  const from = writes(h).length;
  footerNow(h, 1);
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => latched(h) && ended(h), 5000, 1)).toBe(true);
  expect(outputs(h, from)).toEqual(['M5', 'M9']);
});

it('which faults leave a stop open, and which stop goes on', async () => {
  const h = await turning(() => {});
  h.session.stopJob();
  const s = h.session.state;
  const motion = s.motion!;
  const finish = { ...s, queue: [], writing: null, expected: [], motion: { ...motion, phase: 'finish' as const } };
  expect(stopLeftOpen(s, 'unexpectedResponse')).toBe(true);
  expect(stopLeftOpen(s, 'exceptionReport')).toBe(false);
  expect(stopLeftOpen({ ...s, motion: null }, 'unexpectedResponse')).toBe(false);
  expect(stopLeftOpen({ ...s, motion: { ...motion, reason: 'pause' } }, 'unexpectedResponse')).toBe(false);
  expect(stopLeftOpen(finish, 'unexpectedResponse')).toBe(false);
  const off = { token: 'gc', purpose: 'motion' as const, intent: 'stopJob' as const };
  expect(stopLeftOpen({ ...finish, queue: [{ ...off, line: 'M9' }] }, 'unexpectedResponse')).toBe(true);
  expect(stopLeftOpen({ ...finish, writing: { ...off, line: 'M5', seq: 1 } }, 'unexpectedResponse')).toBe(true);
  expect(stopLeftOpen({ ...finish, queue: [{ ...off, line: 'G90' }] }, 'unexpectedResponse')).toBe(false);
  expect(stopGoesOn(s, 'footerRevisionChanged')).toBe(true);
  expect(stopGoesOn(s, 'unexpectedResponse')).toBe(false);
  expect(stopGoesOn({ ...s, motion: { ...motion, reason: 'pause' } }, 'footerRevisionChanged')).toBe(false);
  expect(stopGoesOn({ ...s, motion: { ...motion, footer: 3 } }, 'footerRevisionChanged')).toBe(false);
  expect(stopGoesOn({ ...s, overlays: ['ORPHANED_MOTION'] }, 'footerRevisionChanged')).toBe(false);
});
