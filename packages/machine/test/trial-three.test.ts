/** Trial: the late answer to the S of the check, with the second identification, the stop wish and the reload check. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { EN_APPROVED as JOB_APPROVED, jobHarness, runUntil, start, writes } from './jobHarness.ts';
import { EN_APPROVED, answers, motionLines, num, realtimeNames } from './motionHarness.ts';
import { Driver, SIM_INFO } from './sessionDriver.ts';
import { PORT, SimTransport } from './simTransport.ts';

const LATE = '{"r":{},"f":[3,102,10]}';
const STRAY = '{"r":{"n":7,"x":1},"f":[3,0,9]}';
const held = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 17) });
const flushing = (d: Driver) => (token: string) => token === 'stat' && d.state.motion?.phase === 'flush';
const lines = (d: Driver, from = 0) => d.effects.slice(from).flatMap(e => (e.kind === 'writeLine' ? [e.line.trim()] : []));

function opened(unknown: boolean): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.intent({ intent: 'connect', port: PORT, expectedDeviceId: null, unknown });
  d.feed({ type: 'transportAcquired', epoch: d.state.epoch });
  d.feed({ type: 'opened', epoch: d.state.epoch, info: SIM_INFO, checkAnswerOwed: true });
  return d;
}

/** The first identification is broken off by an unexpected response at `hv`: the 500 ms wait runs. */
function waiting(unknown = false): Driver {
  const d = opened(unknown);
  d.answer(held, asked => asked === 'hv');
  d.written();
  d.line(STRAY);
  expect(d.state.fault?.cause).toBe('unexpectedResponse');
  expect(d.state.timers.settle).toBeDefined();
  expect(d.state.checkAnswerOwed).toBe(true);
  return d;
}

describe.each([false, true])('previous session unfinished: %s', unknown => {
  it('in the 500 ms wait: dropped, the second identification goes on', () => {
    const d = waiting(unknown);
    d.line(LATE);
    d.fire('settle');
    d.answer(held);
    expect(d.state.classification).toMatchObject({ dialectId: 'tinyg-en' });
    expect(d.state.identity).toMatchObject({ id: 'EN-1' });
  });

  it('in the 500 ms wait: that was the one answer, a second one is not covered', () => {
    const d = waiting(unknown);
    d.line(LATE);
    expect(d.state.checkAnswerOwed).toBe(false);
  });

  const STEPS = ['sr', 'fb', 'fv', 'hp', 'id', 'hv', 'fbs', 'spep', 'prbp', 'fstk', 'os', 'spph', 'stat', 'hold', 'vel', 'qr', 'home'];
  it.each(STEPS)('in the second identification, while %s is asked: dropped, the question gets its own answer', token => {
    const d = waiting(unknown);
    d.fire('settle');
    d.answer(held, asked => asked === token);
    expect(d.writing).toBe(token);
    d.written();
    const { expected } = d.state;
    d.line(LATE);
    expect(d.state.expected).toEqual(expected);
    expect(d.state.checkAnswerOwed).toBe(false);
    d.line(held[token] as string);
    d.answer(held);
    expect(d.state.classification).toMatchObject({ dialectId: 'tinyg-en', mode: 'full' });
    expect(d.state.identity).toMatchObject({ id: 'EN-1', fb: 450.01 });
  });

  it.each(['wait', 'second'])('Stop job, then the late answer (%s): one full stop, spindle off', when => {
    const d = waiting(unknown);
    d.intent({ intent: 'stopJob' });
    if (when === 'wait') d.line(LATE);
    d.fire('settle');
    if (when === 'second') { d.answer(held, asked => asked === 'id'); d.written(); d.line(LATE); d.line(held.id as string); }
    d.answer(held, flushing(d));
    d.answer(answers());
    expect(realtimeNames(d).filter(n => n === 'flush')).toHaveLength(1);
    expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  });

  it('it does not start a second identification: the one try is left for a real unexpected response', () => {
    const d = opened(unknown);
    d.answer(held, asked => asked === 'hv');
    d.written();
    d.line(LATE);
    expect(d.state.fault).toBeNull();
    expect(d.state.secondTry).toBeUndefined();
    d.line(STRAY);
    expect(d.state.secondTry).toBe('running');
  });

  it('questions stopped by motion, Stop job, the late answer before the hold: the questions go on and the stop follows', () => {
    const d = opened(unknown);
    d.answer(held, asked => asked === 'prbp');
    d.written();
    d.line('{"sr":{"stat":5,"vel":55.97}}');
    d.line(held.prbp as string);
    d.intent({ intent: 'stopJob' });
    d.line(LATE);
    d.line('{"sr":{"stat":6,"hold":6,"vel":0.00}}');
    d.answer(held, flushing(d));
    d.answer(answers());
    expect(d.state.fault).toBeNull();
    expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  });
});

it('at rest after a reload, home 0: the reload check decides the same with the late answer at home', () => {
  const run = (late: boolean) => {
    const d = opened(true);
    d.answer(answers(), asked => asked === 'home');
    d.written();
    if (late) d.line(LATE);
    d.line(answers().home as string);
    d.answer(answers());
    return { overlays: d.state.overlays, notices: d.state.notices, base: d.state.base, fault: d.state.fault, lines: lines(d) };
  };
  expect(run(true)).toEqual(run(false));
});

describe('the fake board, which gets ESC S LF in the job it still runs', () => {
  beforeEach(() => { Object.defineProperty(SimTransport.prototype, 'checkAnswerOwed', { value: true, configurable: true }); });
  afterEach(() => { Reflect.deleteProperty(SimTransport.prototype, 'checkAnswerOwed'); });
  const ZIGZAG = ['G21 G90', 'M3 S1000', 'G0 X0 Y0', ...Array.from({ length: 150 }, (_, i) => `G1 X${i % 2 === 0 ? 10 : 0} Y${(i * 0.1).toFixed(1)} F300`), 'M30'].join('\n');
  it.each([[3, 400], [3, 1310], [3, 1345], [3, 1800], [4, 400], [4, 1310], [4, 1800], [4, 2290]])('jv %i, connected %i ms after the cut', async (jv, after) => {
    const h = await jobHarness({
      device: { build: { fb: 450.08, fv: 0.97, hv: 8, layout: 10003 }, reportedRampMs: 500 },
      session: { manifest: { ...JOB_APPROVED, builds: JOB_APPROVED.builds.map(b => ({ ...b, fb: 450.08 })) } },
    });
    (h.device as TinyGEdgeNextModel).settings.setRam('jv', jv);
    await start(h, ZIGZAG);
    await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 40, 200_000, 100);
    const id = h.session.state.identity?.id ?? '';
    h.endpoint.disconnect();
    await h.run(after);
    h.session.acknowledgeLost();
    h.endpoint.reconnect();
    h.endpoint.hostWrite(new Uint8Array([0x1b, 0x53, 0x0a]));
    await h.run(250);
    void h.session.connect(PORT, { interruptedJobs: new Map([[id, null]]) });
    const answered = () => h.transports.at(-1)?.events.some(e => e.dir === 'r' && new TextDecoder().decode(e.bytes).includes(',102,')) === true;
    const came = await runUntil(h, answered, 30_000, 50);
    await h.run(200);
    process.stderr.write(`LATE came ${came} asking ${h.session.state.base} fault ${h.session.state.fault?.cause}\n`);
    h.session.stopJob();
    await runUntil(h, () => writes(h).includes('M5'), 5000, 10);
    await h.run(1000);
    const s = h.session.snapshot;
    const got = h.transports.flatMap(t => t.events).filter(e => e.dir === 'r').map(e => new TextDecoder().decode(e.bytes)).join('').split('\n').filter(l => l.includes(',102,'));
    process.stderr.write(`RUN jv ${jv} after ${after} fault ${s.fault?.cause} overlays ${s.overlays.join()} owed ${h.session.state.checkAnswerOwed} got ${got.join(' ')}\n`);
    expect(h.device.snapshot().spindle).toBe('off');
    expect(s.overlays).not.toContain('ORPHANED_MOTION');
  }, 20_000);
});
