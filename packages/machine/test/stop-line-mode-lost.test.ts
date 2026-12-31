/**
 * Stop job while `{"rxm":1}` is on its way and its answer never comes (review, 2026-12-31, SP-R5). The board is in line
 * mode then, and its next answer carries the new footer. That was taken for a reset: no M5 and no M9 went out, and
 * nothing said that the spindle may still be on. And where a FAULT does cut a stop short, it says so at once.
 */
import { STOP_TEXT } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import { stopLeftOpen } from '../src/session/faultStop.ts';
import { EN_APPROVED, JOBS_RELEASE, jobLines, runUntil, start, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
const WRITE = '{"rxm":1}';
const outputs = (h: Harness, from: number) => writes(h).slice(from).filter((w) => /^M\d/.test(w));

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

/** What the board makes of the line-mode write, when its answer does not come through. */
const LOSSES: Readonly<Record<string, (h: Wire) => void>> = {
  'the answer is lost': (h) => answerInstead(h, null),
  'the answer is damaged': (h) => answerInstead(h, '{"r":{"rxm":1},"f":[3,0,'),
  'the line itself is lost': (h) => {
    const send = h.endpoint.hostWrite.bind(h.endpoint);
    h.endpoint.hostWrite = (bytes) => { if (new TextDecoder().decode(bytes).trim() !== WRITE) send(bytes); };
  },
};

/** The board takes the write; `text` comes in place of its answer. */
function answerInstead(h: Wire, text: string | null): void {
  let done = false;
  h.swap = (line) => {
    if (done || !line.startsWith('{"r":{"rxm":1}')) return line;
    done = true;
    return text;
  };
}

describe.each(Object.keys(LOSSES))('Stop job at the line-mode write, %s', (loss) => {
  it.each(['stopJob', 'spindleOffNow'] as const)('%s: M5 and M9 go out, and the board is left as it was found', async (intent) => {
    const h = await turning(LOSSES[loss] as (h: Wire) => void);
    const from = writes(h).length;
    expect(h.session[intent]()).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000)).toBe(true);
    expect(outputs(h, from)).toEqual(['M5', 'M9']);
    expect(h.device.snapshot()).toMatchObject({ spindle: 'off', coolant: { flood: false } });
    expect(h.session.state).toMatchObject({ fault: null, notices: { motion: { text: STOP_TEXT.stopped } } });
    await h.run(4000);
    expect(jobLines(h, from)).toEqual([]);
    expect(h.session.state).toMatchObject({ footerRev: 2, rxm: { step: null, pending: false, footerExpect: null } });
  });
});

it('the new footer is expected once: after an answer with the old one, a change is a FAULT again', async () => {
  const h = await turning(LOSSES['the line itself is lost'] as (h: Wire) => void);
  h.session.stopJob();
  expect(await runUntil(h, () => h.session.state.rxm.step === null, 5000, 1)).toBe(true);
  expect(h.session.state.rxm.footerExpect).toBe(3);
  expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000)).toBe(true);
  expect(h.session.state.rxm.footerExpect).toBeNull();
  h.session.read(['stat']);
  h.swap = (line) => line.replace('"f":[2,', '"f":[3,');
  expect(await runUntil(h, () => h.session.state.fault !== null, 1000)).toBe(true);
  expect(h.session.state.fault?.cause).toBe('footerRevisionChanged');
});

describe('a FAULT cuts a stop short', () => {
  it.each([
    ['a changed footer', '{"r":{"stat":3},"f":[1,0,10]}', 'footerRevisionChanged'],
    ['a reset', '{"r":{"fv":0.97,"fb":450.01,"hp":1,"hv":8,"id":"X","msg":"SYSTEM READY"},"f":[1,0,0]}', 'bannerAfterReady'],
  ])('%s: it says at once that the outputs may still be on, with the E-stop advice', async (_, line, cause) => {
    const h = await turning(() => {});
    h.session.stopJob();
    h.say(line);
    expect(await runUntil(h, () => h.session.state.fault !== null, 100, 1)).toBe(true);
    expect(h.session.state.fault?.cause).toBe(cause);
    expect(h.session.state.notices).toMatchObject({ adviseEstop: true, motion: { kind: 'failed', text: MAY_BE_ON, outputsPending: true } });
  });

  it('not when M5 and M9 were answered, not for another motion, and not after an alarm, which turned them off', async () => {
    const h = await turning(() => {});
    h.session.stopJob();
    const s = h.session.state;
    const finish = { ...s, queue: [], writing: null, expected: [], motion: { ...s.motion!, phase: 'finish' as const } };
    expect(stopLeftOpen(s, 'unexpectedResponse')).toBe(true);
    expect(stopLeftOpen(s, 'exceptionReport')).toBe(false);
    expect(stopLeftOpen({ ...s, motion: null }, 'unexpectedResponse')).toBe(false);
    expect(stopLeftOpen({ ...s, motion: { ...s.motion!, reason: 'pause' } }, 'unexpectedResponse')).toBe(false);
    expect(stopLeftOpen(finish, 'unexpectedResponse')).toBe(false);
    const off = { token: 'gc', purpose: 'motion' as const, intent: 'stopJob' as const };
    expect(stopLeftOpen({ ...finish, queue: [{ ...off, line: 'M9' }] }, 'unexpectedResponse')).toBe(true);
    expect(stopLeftOpen({ ...finish, writing: { ...off, line: 'M5', seq: 1 } }, 'unexpectedResponse')).toBe(true);
    expect(stopLeftOpen({ ...finish, queue: [{ ...off, line: 'G90' }] }, 'unexpectedResponse')).toBe(false);
  });
});
