/** T-S147, part 5: any press during the lift stops the machine at once, and nothing lifts or resumes after it. */
import { describe, expect, it } from 'vitest';
import type { SessionEvent, SessionIntent } from '../src/index.ts';
import { runUntil, writes } from './jobHarness.ts';
import { LiftDriver, cutting, liftBoard, liftOf, swap } from './liftHarness.ts';
import type { Harness } from './sessionHarness.ts';

const STOP: SessionIntent = { intent: 'stopJob', origin: 'page' };
const PAUSE: SessionIntent = { intent: 'feedhold' };
const OFF: SessionIntent = { intent: 'spindleOffNow' };
const UP = 'G53 G0 Z4';

type Step = 'rest' | 'read' | 'prepare' | 'confirm' | 'move' | 'settle' | 'verify';

/** Stop job was pressed, and its lift has come to `step`. */
async function lifting(step: Step, more = 0): Promise<Harness> {
  const h = await liftBoard();
  await cutting(h);
  h.session.stopJob('page');
  expect(await runUntil(h, () => h.session.state.motion?.lift?.step === step, 5000, 1)).toBe(true);
  await h.run(more);
  return h;
}

const gcode = (h: Harness, from: number) => writes(h).slice(from).filter((w) => !w.startsWith('{'));
const stopped = (h: Harness) => runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000, 1);

describe.each<[string, SessionIntent, readonly string[]]>([
  ['Stop job', STOP, ['M5', 'M9', 'G90']],
  ['Spindle off', OFF, ['M5', 'M9', 'G90']],
  ['Pause', PAUSE, ['G90']],
])('%s while Z rises', (_name, press, closing) => {
  it('writes ! at once, ends the lift and stops short of the height', async () => {
    const h = await lifting('settle', 150);
    expect(h.session.state.live.mpo.z).toBeLessThan(3);
    const from = writes(h).length;
    expect(h.session.request(press).allowed).toBe(true);
    await h.run(0);
    expect(writes(h)[from]).toBe('!');
    expect(await stopped(h)).toBe(true);
    expect(gcode(h, from)).toEqual(['!', '%', ...closing]);
    expect(liftOf(h)).toEqual({ state: 'closed', why: 'interrupted' });
    expect(h.session.state.live.mpo.z).toBeLessThan(4);
    expect(h.session.state.fault).toBeNull();
    await h.run(5000);
    expect(writes(h).filter((w) => w === UP)).toHaveLength(1);
  });

  it.each<Step>(['rest', 'read', 'prepare', 'confirm'])('before the move (%s) nothing lifts', async (step) => {
    const h = await lifting(step);
    const from = writes(h).length;
    h.session.request(press);
    await h.run(0);
    expect(writes(h)[from]).toBe('!');
    expect(await stopped(h)).toBe(true);
    expect(liftOf(h)).toEqual({ state: 'closed', why: 'pressedAgain' });
    await h.run(5000);
    expect(writes(h)).not.toContain(UP);
  });

  it('is written again when the board takes the move only after it', async () => {
    const h = await liftBoard();
    await cutting(h);
    swap(h, { [UP]: 60 });
    h.session.stopJob('page');
    await runUntil(h, () => writes(h).includes(UP), 5000, 1);
    await h.run(5);
    const from = writes(h).length;
    h.session.request(press);
    expect(await stopped(h)).toBe(true);
    expect(gcode(h, from).slice(0, 3)).toEqual(['!', '!', '%']);
    expect(h.session.state.live.mpo.z).toBeLessThan(0);
  });
});

describe('during the lift', () => {
  it.each([STOP, OFF])('after a Pause, %o still turns spindle and coolant off', async (press) => {
    const h = await lifting('settle', 150);
    const from = writes(h).length;
    h.session.request(PAUSE);
    await h.run(10);
    h.session.request(press);
    expect(await stopped(h)).toBe(true);
    expect(gcode(h, from).slice(-3)).toEqual(['M5', 'M9', 'G90']);
  });

  it('Resume is refused, also after a press', async () => {
    const h = await lifting('settle', 150);
    expect(h.session.request({ intent: 'resume' }).allowed).toBe(false);
    h.session.request(PAUSE);
    for (let i = 0; i < 300 && h.session.state.job?.phase !== 'stopped'; i++) {
      expect(h.session.request({ intent: 'resume' }).allowed).toBe(false);
      await h.run(5);
    }
    expect(h.session.state.job?.phase).toBe('stopped');
    expect(writes(h)).not.toContain('~');
  });

  it('letting go of a jog button changes nothing', async () => {
    const h = await lifting('settle', 150);
    h.session.request({ intent: 'feedhold', release: true, owner: { pendantId: 'ab', n: 1, gesture: 1 } });
    expect(await stopped(h)).toBe(true);
    expect(liftOf(h)).toEqual({ state: 'closed', why: 'reached' });
  });
});

describe('after the queue was cleared, before the lift', () => {
  /** The state between `%` and the lift, from a real stop. */
  async function at(phase: 'flush' | 'finish' | 'lift'): Promise<LiftDriver> {
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page');
    expect(await runUntil(h, () => h.session.state.motion?.phase === phase, 5000, 1)).toBe(true);
    return new LiftDriver(h.session.state);
  }
  const inbound = (d: LiftDriver, event: unknown, later = 1): SessionEvent => ({ type: 'inbound', epoch: d.state.epoch, at: tickOf(d) + later, event }) as SessionEvent;
  const tickOf = (d: LiftDriver): number => (d.lift as { tick: number }).tick;

  it.each(['flush', 'finish', 'lift'] as const)('a line that cannot be read ends the chance (%s)', async (phase) => {
    const d = await at(phase);
    expect(d.lift?.state).toBe('open');
    d.send(inbound(d, { kind: 'Garbled', reason: 'invalid-json', line: '{"r' }));
    expect(d.lift?.state).toBe('closed');
  });

  it.each([{ n: 4 }, {}])('a late answer to a line of the file ends the chance, with or without its number: %o', async (r) => {
    const d = await at('flush');
    const owed = { token: 'gc', purpose: 'job' as const, index: 3, late: true };
    d.state = { ...d.state, writing: null, expected: [owed] };
    d.send(inbound(d, { kind: 'Response', r, footer: { rev: d.state.footerRev, status: 0, rx: 254 }, line: JSON.stringify({ r }) }));
    expect(d.state.expected).toEqual([]);
    expect(d.lift).toEqual({ state: 'closed', why: 'disturbed' });
  });

  it('a late answer to a line of the file ends the chance after the flush too, the answer to a closing line does not', async () => {
    const answer = (d: LiftDriver, r: object): SessionEvent => inbound(d, { kind: 'Response', r, footer: { rev: d.state.footerRev, status: 0, rx: 254 }, line: JSON.stringify({ r }) });
    const d = await at('finish');
    const file = { token: 'gc', purpose: 'job' as const, index: 3, late: true };
    const closing = { token: 'gc', purpose: 'motion' as const, intent: 'stopJob' as const, line: 'M5', late: false };
    d.state = { ...d.state, writing: null, expected: [file, closing] };
    const before = d.state;
    expect(d.send(answer(d, {})).lift?.state).toBe('open');
    d.state = before;
    expect(d.send(answer(d, { n: 4 })).lift).toEqual({ state: 'closed', why: 'disturbed' });
  });

  it.each(['flush', 'finish', 'lift'] as const)('a gap of more than 250 ms in the timer ends the chance (%s)', async (phase) => {
    const d = await at(phase);
    const timer = (later: number): SessionEvent => ({ type: 'timer', id: 'motion', seq: d.state.timers.motion!, at: tickOf(d) + later });
    expect(d.state.timers.motion).toBeDefined();
    d.send(timer(250));
    expect(d.lift?.state).toBe('open');
    d.send(timer(251));
    expect(d.lift).toEqual({ state: 'closed', why: 'slept' });
  });

  it('an event without a time ends nothing', async () => {
    const d = await at('lift');
    expect(d.send({ type: 'rotary', epoch: -1, board: null, sequence: 1 }).lift?.state).toBe('open');
  });

  it('nothing is written on an answer that came after such a gap', async () => {
    const h = await lifting('prepare');
    const d = new LiftDriver(h.session.state);
    d.state = { ...d.state, motion: { ...d.state.motion!, lift: { ...d.state.motion!.lift!, until: tickOf(d) + 10_000 } } };
    d.send(inbound(d, { kind: 'Response', r: {}, footer: { rev: d.state.footerRev, status: 0, rx: 254 }, line: '{"r":{}}' }, 251));
    expect(d.state.job?.lift?.state).toBe('closed');
    expect(d.state.motion).toBeNull();
  });

  it('the move is not written when its last fact came after such a gap', async () => {
    const h = await lifting('confirm');
    const last = () => {
      const { queue, expected } = h.session.state;
      return queue.length === 0 && expected.length === 1 && expected[0]?.token === 'z';
    };
    expect(await runUntil(h, last, 1000, 0.1)).toBe(true);
    const after = (gap: number): LiftDriver => {
      const d = new LiftDriver(h.session.state);
      d.state = { ...d.state, writing: null, motion: { ...d.state.motion!, lift: { ...d.state.motion!.lift!, until: tickOf(d) + 10_000 } } };
      const r = { z: d.state.values['z']!.value };
      return d.send(inbound(d, { kind: 'Response', r, footer: { rev: d.state.footerRev, status: 0, rx: 254 }, line: JSON.stringify({ r }) }, gap));
    };
    expect(after(250).state.motion?.lift?.step).toBe('move');
    const late = after(251);
    expect(late.state.motion).toBeNull();
    expect(late.lift?.state).toBe('closed');
  });
});

describe('one answer too many', () => {
  it.each(['M5', 'M9', 'G90'])('here to %s, ends the job and lifts nothing', async (line) => {
    const h = await liftBoard();
    await cutting(h);
    swap(h, { [line]: `${line}\n${line}` });
    h.session.stopJob('page');
    expect(await runUntil(h, () => h.session.state.job?.phase === 'failed', 5000, 1)).toBe(true);
    expect(liftOf(h)).toEqual({ state: 'closed', why: 'notClear' });
    await h.run(5000);
    expect(writes(h).filter((w) => w.startsWith('G53'))).toEqual([]);
  });
});
