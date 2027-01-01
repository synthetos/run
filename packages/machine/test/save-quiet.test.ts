/**
 * A zero that a job sets while the machine moves is saved by the board only once it rests, and in that save the board
 * hears nothing: a line of Run is lost, the board goes into alarm 13 and a finished job is called failed (test board,
 * 2027-01-01). Run sends nothing until the save must be over (offsetSave.ts). Stop commands never wait.
 */
import { TINYG_EN } from '@synthetos/protocol';
import type { TinyGEdgeNextModel, TinyGModelOptions } from '@synthetos/testkit';
import { describe, expect, it } from 'vitest';
import { offsetsSet } from '../src/session/offsetSave.ts';
import { EN_APPROVED, JOBS_RELEASE, confirmFor, jobHarness, load, runUntil, start } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const SAVE = 33;
const RULE = TINYG_EN.limits.offsetSave as { readonly silenceMs: number; readonly perValueMs: number };
const WAIT = { allowed: false, reason: 'Wait a moment.', remedy: '' };
const board = (h: Harness) => h.device as TinyGEdgeNextModel;
const job = (h: Harness) => h.session.snapshot.job;
const pending = (h: Harness) => h.session.state.offsetSave?.phase !== undefined;
const connect = (device: TinyGModelOptions = {}) => jobHarness({ rxm: 1, device: { offsetSaveMs: SAVE, ...device } });
/** Once the job runs its answers come 20 ms later, as through a USB adapter: in the pause between two reads the board may save. */
async function slowLink(): Promise<Harness> {
  const h = harness('en', {
    device: { start: 'ready', rxm: 1, offsetSaveMs: SAVE }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE },
    faults: { faults: [{ kind: 'latency', direction: 'toHost', fromMs: 3600, toMs: 2e9, extraMs: 20 }] },
  });
  void h.session.connect(PORT);
  await h.run(3000);
  return h;
}
const zeros = (systems: number, words = 'Y2 Z3') => Array.from({ length: systems }, (_, i) => `G10 L2 P${i + 1} X${i + 1} ${words}`);
/** A move, the zeros, which the board takes while it still moves, and what follows. */
const inMotion = (then: readonly string[] = ['M30'], lines: readonly string[] = zeros(1)) => ['G21 G90', 'G1 X3 F600', ...lines, 'G1 X6', ...then].join('\n');
const reach = async (h: Harness, phase: string) => { expect(await runUntil(h, () => job(h)?.phase === phase, 30_000, 2)).toBe(true); };

interface Send { readonly at: number; readonly text: string }
/** What goes to the board from now on, and when. */
function sends(h: Harness): readonly Send[] {
  const list: Send[] = [];
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { list.push({ at: h.clock.now(), text: new TextDecoder().decode(bytes).trim() }); send(bytes); };
  return list;
}

/** Nothing was lost, the zero is saved, and Run waits for nothing. */
function expectWhole(h: Harness): void {
  expect(board(h).eepromLostBytes).toBe(0);
  expect(board(h).snapshot().machineState).not.toBe('alarm');
  expect(board(h).settings.eeprom['g54x']).toBe(1);
  expect(h.session.state).toMatchObject({ fault: null, overlays: [], queue: [], expected: [] });
  expect(h.session.state.offsetSave).toBeUndefined();
}

describe('after a job with a zero in motion', () => {
  it.each([0, 60, 120, 180, 240, 260, 280, 300, 320, 340, 360, 420, 600, 900])('a press %s ms after it has ended is never lost', async (ms) => {
    const h = await connect();
    await start(h, inMotion());
    await reach(h, 'done');
    await h.run(ms);
    const press = () => h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 });
    let decision = press();
    for (let waited = 0; !decision.allowed; waited += 5) {
      expect(decision).toMatchObject({ allowed: false, reason: 'Wait a moment.' });
      expect(waited).toBeLessThan(2000);
      await h.run(5);
      decision = press();
    }
    await h.run(4000);
    expectWhole(h);
    expect(board(h).snapshot().position[0]).toBeCloseTo(8); // the G1 X6 in G54, whose X is now 1, and the jog
  });

  it.each([1, 3, 6])('with %s systems set, a read asked for every 90 ms is never lost', async (systems) => {
    const h = await connect();
    await start(h, inMotion(['M30'], zeros(systems)));
    await reach(h, 'done');
    for (let i = 0; i < 40; i++) {
      h.session.request({ intent: 'read', tokens: ['g54'] });
      await h.run(90);
    }
    await h.run(3000);
    expectWhole(h);
    expect(job(h)?.phase).toBe('done');
  });

  it('a job whose dwells add up to six seconds ends as done: it is not read for five seconds at rest', async () => {
    const h = await slowLink();
    await start(h, inMotion(['M30'], ['G4 P6', 'G1 X4', ...zeros(1)]));
    await reach(h, 'done');
    await h.run(5000);
    expectWhole(h);
  });

  it('a dwell of eight seconds at the end, which the board does not report, ends in neither a lost line nor an alarm', async () => {
    const h = await slowLink();
    await start(h, inMotion(['G4 P8']));
    await reach(h, 'done');
    await h.run(5000);
    expectWhole(h);
  });

  it('a Start after Stop job waits for it and says so, and then goes', async () => {
    const h = await connect();
    await load(h, inMotion());
    const again = () => h.session.startJob([], confirmFor(h));
    expect(again()).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.offsetSave !== undefined, 5000, 1)).toBe(true);
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await reach(h, 'stopped');
    expect(pending(h)).toBe(true);
    expect(h.session.snapshot.connectionReads).toBe('read');
    expect(again()).toMatchObject(WAIT);
    expect(await runUntil(h, () => again().allowed, 5000)).toBe(true);
    await h.run(300);
    await reach(h, 'done');
    await h.run(3000);
    expectWhole(h);
  });
});

describe('at a stop inside the job', () => {
  it.each([
    ['a program stop', ['M0', 'G1 X9', 'M30'], [], 'programStop'],
    ['a breakpoint', ['G1 X9', 'M30'], [5], 'breakpoint'],
    ['a tool change', ['T2 M6', 'G1 X9', 'M30'], [], 'toolChange'],
  ] as const)('%s: a Resume pressed at any time is not lost', async (_, then, breakpoints, phase) => {
    for (const ms of [0, 200, 300, 400, 800]) {
      const h = await connect();
      await start(h, inMotion(then), breakpoints);
      await reach(h, phase);
      await h.run(ms);
      const resume = () => h.session.request({ intent: 'resume' }).allowed;
      expect(await runUntil(h, resume, 3000, 5)).toBe(true);
      await reach(h, 'done');
      await h.run(4000);
      expectWhole(h);
    }
  });

  it('a tool change: M5 and M9 go out as soon as without a zero', async () => {
    const until = async (lines: readonly string[]) => {
      const h = await connect();
      await start(h, inMotion(['T2 M6', 'M30'], lines));
      const sent = sends(h);
      expect(await runUntil(h, () => board(h).snapshot().position[0] > 4, 10_000, 1)).toBe(true);
      expect(await runUntil(h, () => board(h).snapshot().cycleState === 'off', 10_000, 1)).toBe(true);
      const rest = h.clock.now();
      await reach(h, 'toolChange');
      return (sent.find((w) => w.text === 'M5') as Send).at - rest;
    };
    expect(await until(zeros(1))).toBeLessThanOrEqual((await until([])) + 20);
  });

  it('a pause: the board still holds the move, so it is read on without a wait', async () => {
    const h = await connect();
    await start(h, inMotion(['G1 X60', 'M30']));
    await h.run(1500);
    h.session.feedhold();
    await reach(h, 'paused');
    expect(h.session.state.offsetSave).toMatchObject({ values: ['54x', '54y', '54z'] });
    expect(pending(h)).toBe(false);
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    await reach(h, 'done');
    await h.run(4000);
    expectWhole(h);
  });
});

describe('stops', () => {
  /** At rest at the breakpoint, not before the first move. */
  const waiting = (h: Harness) => runUntil(h, () => pending(h) && board(h).snapshot().position[0] > 6, 20_000, 1);

  it.each([0, 100, 200, 400, 600, 680])('Stop job %s ms into the wait goes out at once, M5 and M9 with it, and the save is waited for after it', async (ms) => {
    const h = await connect();
    await start(h, inMotion(['G1 X9', 'M30']), [5]);
    expect(await waiting(h)).toBe(true);
    await h.run(ms);
    expect(pending(h)).toBe(true);
    const sent = sends(h);
    const at = h.clock.now();
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await h.run(0);
    expect(sent[0]).toEqual({ at, text: '!' });
    await reach(h, 'stopped');
    expect(sent.filter((w) => w.text === 'M5' || w.text === 'M9')).toHaveLength(2);
    expect((sent.find((w) => w.text === 'M5') as Send).at - at).toBeLessThan(300);
    await h.run(5000);
    expectWhole(h);
  });

  it('Spindle off in the wait after a zero with a Pause goes out at once', async () => {
    const h = await connect();
    h.session.request({ intent: 'setWorkZero', axes: ['x'] });
    await h.run(20);
    h.session.feedhold();
    await h.run(100);
    expect(pending(h)).toBe(true);
    const sent = sends(h);
    const at = h.clock.now();
    expect(h.session.spindleOffNow()).toEqual({ allowed: true });
    await h.run(30);
    expect(sent[0]).toEqual({ at, text: '!' });
    await h.run(300);
    expect(sent.map((w) => w.text)).toContain('M5');
  });

  it('a stop that falls into the save is lost; the alarm of the board switches the spindle off', async () => {
    const h = await connect({ offsetSaveMs: 60 });
    await start(h, inMotion(['G1 X9', 'M30'], ['M3 S1000', ...zeros(1)]), [6]);
    expect(await waiting(h)).toBe(true);
    const writes = board(h).eepromWrites;
    expect(await runUntil(h, () => board(h).eepromWrites > writes, 2000, 1)).toBe(true);
    expect(board(h).snapshot().spindle).toBe('cw');
    h.session.stopJob();
    await h.run(200);
    expect(board(h).eepromLostBytes).toBeGreaterThan(0);
    expect(board(h).snapshot()).toMatchObject({ spindle: 'off', machineState: 'alarm' });
    expect(h.session.state.fault).not.toBeNull();
  });
});

describe('a zero that Run sets at rest', () => {
  const setZero = (h: Harness) => h.session.request({ intent: 'setWorkZero', axes: ['x', 'y', 'z'] });
  async function away(): Promise<Harness> {
    const h = await connect();
    h.session.request({ intent: 'jog', axes: { x: 1, y: 1 }, distanceMm: 5, feed: 1000 });
    await h.run(3000);
    return h;
  }

  it('is saved before its answer: nothing goes out until then, and nothing waits after it', async () => {
    const h = await away();
    const sent = sends(h);
    expect(setZero(h)).toEqual({ allowed: true });
    await h.run(1000);
    expect(sent[0]?.text).toBe('G10 L20 P1 X0 Y0 Z0');
    expect((sent[1] as Send).at - (sent[0] as Send).at).toBeGreaterThanOrEqual(100 + 2 * SAVE);
    expect((sent[1] as Send).at - (sent[0] as Send).at).toBeLessThan(250);
    expect(board(h).settings.eeprom['g54x']).toBe(5);
    expect(h.session.state.offsetSave).toBeUndefined();
    await h.run(2000);
    expect(board(h).eepromLostBytes).toBe(0);
    expect(h.session.state).toMatchObject({ fault: null, motion: null });
  });

  it('with a Pause right behind it is saved later, and waited for', async () => {
    const h = await away();
    setZero(h);
    await h.run(20);
    h.session.feedhold();
    await h.run(100);
    expect(board(h).settings.eeprom['g54x'] ?? 0).toBe(0);
    expect(h.session.state.offsetSave).toMatchObject({ values: ['54x', '54y', '54z'], phase: 'silence' });
    await h.run(5000);
    expect(board(h).settings.eeprom['g54x']).toBe(5);
    expect(board(h).eepromLostBytes).toBe(0);
    expect(h.session.state.offsetSave).toBeUndefined();
  });
});

describe('how long the wait is', () => {
  /** From the last byte before the silence to the first line after it. */
  async function silence(lines: readonly string[]): Promise<number> {
    const h = await connect();
    await start(h, inMotion(['M30'], lines));
    const sent = sends(h);
    expect(await runUntil(h, () => pending(h), 20_000, 1)).toBe(true);
    let last = 0;
    expect(await runUntil(h, () => { if (h.session.state.offsetSave?.phase === 'silence') last = h.session.state.live.lastRxAt as number; return h.session.state.offsetSave === undefined; }, 5000, 1)).toBe(true);
    await h.run(50);
    expect(sent.filter((w) => w.at > last && w.at < last + RULE.silenceMs)).toEqual([]);
    return (sent.find((w) => w.at > last) as Send).at - last;
  }

  it('it grows with the values that may have changed, each counted once', async () => {
    const one = await silence(['G10 L2 P1 X1']);
    expect(one).toBeGreaterThanOrEqual(RULE.silenceMs + RULE.perValueMs);
    expect(one).toBeLessThan(RULE.silenceMs + RULE.perValueMs + 30);
    const three = await silence(['G10 L2 P1 X1 Y2', 'G10 L20 P1 X1 Z2']);
    expect(three).toBeGreaterThanOrEqual(RULE.silenceMs + 3 * RULE.perValueMs);
    expect(three).toBeLessThan(RULE.silenceMs + 3 * RULE.perValueMs + 30);
  });

  it('with eighteen values a heartbeat ends it: it comes behind the save', async () => {
    const many = await silence(zeros(6));
    expect(many).toBeGreaterThan(990);
    expect(many).toBeLessThan(RULE.silenceMs + 18 * RULE.perValueMs);
  });
});

it('the liveness byte waits too: it would be lost like a line', async () => {
  const h = await connect();
  await start(h, inMotion());
  expect(await runUntil(h, () => pending(h), 20_000, 1)).toBe(true);
  const sent = sends(h);
  expect(h.session.enq()).toMatchObject(WAIT);
  expect(sent).toEqual([]);
  expect(await runUntil(h, () => h.session.state.offsetSave === undefined, 3000, 5)).toBe(true);
  expect(h.session.enq()).toEqual({ allowed: true });
});

it('a restart of the board ends the wait: what was not saved is gone', async () => {
  const h = await connect();
  await start(h, inMotion());
  expect(await runUntil(h, () => pending(h), 20_000, 1)).toBe(true);
  board(h).resetBoard();
  await h.run(1500);
  expect(h.session.state.offsetSave).toBeUndefined();
  expect(h.session.state.timers.save).toBeUndefined();
});

it('a lost link ends the wait', async () => {
  const h = await connect();
  await start(h, inMotion());
  expect(await runUntil(h, () => pending(h), 20_000, 1)).toBe(true);
  h.endpoint.disconnect();
  await h.run(100);
  expect(h.session.state.overlays).toContain('LOST');
  expect(h.session.state.offsetSave).toBeUndefined();
  expect(h.session.state.timers.save).toBeUndefined();
});

it('reads the offsets a line may change', () => {
  expect(offsetsSet('N5 G10 L2 P1 X1 Y-2.5')).toEqual(['54x', '54y']);
  expect(offsetsSet('G10 L20 P6 Z0 A0')).toEqual(['59z', '59a']);
  expect(offsetsSet('G1 X10 Y2')).toEqual([]);
  expect(offsetsSet('G0 X1')).toEqual([]);
  expect(offsetsSet('{"g10":null}')).toEqual([]);
});
