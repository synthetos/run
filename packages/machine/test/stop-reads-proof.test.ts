/**
 * What counts as the proof of rest of a Stop job, and what M5 waits for (review of stop-reads-first, 2026-12-31): a read
 * asked for in advance never holds M5 up, `%` is not sent right after one, and answers of two cycles never make up one.
 */
import { describe, expect, it } from 'vitest';
import { reduce, type SessionState } from '../src/index.ts';
import { passSlowRead } from '../src/session/stopReads.ts';
import { DEFAULT_TIMINGS } from '../src/session/types.ts';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const CONFIG = { release: JOBS_RELEASE, manifest: EN_APPROVED, timings: DEFAULT_TIMINGS };
const CHANGE = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M30'].join('\n');
const LONG = ['G21 G90', 'M3 S1000', 'G1 X60 F1200', 'G1 X0', 'G1 X60', 'M30'].join('\n');
const STAT = '{"stat":null}';
const LAST = '{"qr":null}';

interface Stop { readonly h: Harness; readonly wire: string[]; readonly times: number[]; readonly m5: () => number }

/** Stop job at `place`; from the press on each answer takes `slow` ms, and the board does not get the reads `lost`. */
async function stopAt(place: 'moving' | 'toolChange', slow: number, lost: readonly number[] = []): Promise<Stop> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  const wire: string[] = [];
  const times: number[] = [];
  let pressed = Infinity;
  let reads = 0;
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => {
    const line = new TextDecoder().decode(bytes).trim();
    if (pressed === Infinity) return send(bytes);
    wire.push(line);
    times.push(h.clock.now() - pressed);
    if (!line.startsWith('{') || !lost.includes(++reads)) send(bytes);
  };
  const listen = h.endpoint.onHostData.bind(h.endpoint);
  h.endpoint.onHostData = (receive) => listen((chunk) => {
    const bytes = chunk.slice();
    if (slow > 0 && pressed !== Infinity) h.clock.setTimeout(() => receive(bytes), slow);
    else receive(bytes);
  });
  void h.session.connect(PORT);
  await h.run(3000);
  await start(h, place === 'moving' ? LONG : CHANGE);
  const there = () => (place === 'moving' ? h.device.snapshot().velocity > 600 : h.session.state.job?.phase === 'toolChange');
  expect(await runUntil(h, there, 20_000)).toBe(true);
  await h.run(place === 'moving' ? 0 : 500);
  pressed = h.clock.now();
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => wire.includes('M5'), 6000, 1)).toBe(true);
  return { h, wire, times, m5: () => times[wire.indexOf('M5')] as number };
}

const reads = (lines: readonly string[]) => lines.filter((l) => l.startsWith('{')).length;

describe('slow answers', () => {
  it.each([115, 130, 260])('%i ms: losing the read asked for in advance does not hold M5 up', async (slow) => {
    const whole = await stopAt('moving', slow);
    const last = reads(whole.wire.slice(0, whole.wire.indexOf('M5')));
    expect(whole.wire[whole.wire.indexOf('M5') - 1]).toBe(STAT); // the one in advance
    const { h, m5 } = await stopAt('moving', slow, [last]);
    expect(m5()).toBe(whole.m5());
    expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 4000)).toBe(true);
    await h.run(9000);
    expect(h.session.state).toMatchObject({ expected: [], queue: [], overlays: [], fault: null, motion: null });
    expect(h.device.snapshot().spindle).toBe('off');
  });

  // The last number: how long M5 took when every read waited for the one before it (measured at 6cd3e471).
  it.each([
    ['moving', 105, 2000],
    ['moving', 115, 2183],
    ['toolChange', 105, 1103],
    ['toolChange', 115, 1203],
  ] as const)('%s, %i ms: M5 is not later than with one read at a time', async (place, slow, oneAtATime) => {
    expect((await stopAt(place, slow)).m5()).toBeLessThan(oneAtATime);
  });
});

it.each([105, 110, 118, 130, 200])('%i ms: the board is not asked for the next cycle right before the flush', async (slow) => {
  const { wire } = await stopAt('moving', slow);
  expect(wire[wire.indexOf('%') - 1]).toBe(LAST);
});

it('a read owed for long enough is passed at the press, not at the next tick', async () => {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  void h.session.connect(PORT);
  await h.run(3000);
  const slow = { token: 'qr', purpose: 'poll' as const, late: false, writtenAt: 900 };
  const after = (writtenAt: number) => reduce(CONFIG, { ...h.session.state, expected: [{ ...slow, writtenAt }] }, { type: 'intent', at: 1000, request: { intent: 'stopJob' } }).state;
  expect(after(900)).toMatchObject({ expected: [{ token: 'qr', passed: true }], writing: { purpose: 'modes' } });
  expect(after(901).writing).toBeNull();
});

describe('the reads of a stop, one step at a time', () => {
  /** A stop at rest, waiting for the answers `expected`. */
  async function holding(expected: SessionState['expected'], phase: 'hold' | 'finish' = 'hold'): Promise<SessionState> {
    const { h } = await stopAt('toolChange', 0);
    const s = h.session.state;
    return { ...s, writing: null, queue: [], expected, motion: { ...s.motion!, phase } };
  }
  const poll = (token: string, writtenAt: number) => ({ token, purpose: 'poll' as const, late: false, writtenAt });

  const answered = (s: SessionState, token: string, at: number) => reduce(CONFIG, s, { type: 'inbound', epoch: s.epoch, at,
    event: { kind: 'Response', line: '', r: { [token]: 0 }, footer: { rev: 3, status: 0, field3: 20, raw: [] } } as never });

  it('a cycle whose last reads were lost, then one whose first is: what is left of both is no whole cycle', async () => {
    const s = await holding([{ ...poll('hold', 1000), cycle: 9 }]);
    const earlier = { failed: false, stat: 3, hold: 0, vel: 0, cycle: 5 };
    expect(answered({ ...s, polled: earlier }, 'hold', 1010).state.polled).toEqual({ failed: false, hold: 0, cycle: 9 });
    expect(answered({ ...s, polled: { ...earlier, cycle: 9 } }, 'hold', 1010).state.polled).toEqual({ ...earlier, cycle: 9 });
  });

  it('a cycle asked for before the `%` is not read after it: only a later one can show an empty queue (SR-6)', async () => {
    const s = await holding([{ ...poll('qr', 1000), cycle: 9, passed: true }]);
    const early = ['stat', 'hold', 'vel', 'qr'].map((token) => ({ token, purpose: 'poll' as const, cycle: 10 }));
    const proof = { ...s, queue: early, polled: { failed: false, stat: 6, hold: 6, vel: 0, cycle: 9 }, motion: { ...s.motion!, confirmed: 1 } };
    const { state, effects } = answered(proof, 'qr', 1260);
    expect(effects).toContainEqual(expect.objectContaining({ kind: 'writeRealtime', name: 'flush' }));
    const reads = [state.writing, ...state.queue].filter((q) => q?.purpose === 'poll');
    expect(reads.map((q) => q?.token)).toEqual(['stat', 'hold', 'vel', 'qr']);
    expect(reads.some((q) => q?.cycle === 10)).toBe(false);
  });

  it('the answer to a passed read: the timer runs on for the later one, from when that was written', async () => {
    const s = await holding([{ ...poll('stat', 1000), passed: true }, poll('hold', 1100)]);
    const { effects } = answered(s, 'stat', 1150);
    const armed = effects.filter((e) => 'id' in e && e.id === 'answer');
    expect(armed).toEqual([expect.objectContaining({ kind: 'armTimer', ms: 1950 })]);
  });

  it('the two travel lines of a phone: one timer, and it runs for the second', async () => {
    const line = { token: 'gc', purpose: 'motion' as const, intent: 'jog' as const, line: 'G1 X1 F100', phonePieceAt: 990 };
    const s = await holding([{ ...line, late: false, writtenAt: 1000 }]);
    const { effects } = reduce(CONFIG, { ...s, writing: { ...line, seq: 9 } }, { type: 'lineWritten', epoch: s.epoch, seq: 9, at: 1050 });
    expect(effects.filter((e) => 'id' in e && e.id === 'answer')).toEqual([expect.objectContaining({ kind: 'armTimer', ms: 2000 })]);
  });

  it('the `home` read of Clear alarm is not passed: its owner has to learn that it got no answer', async () => {
    const pass = async (token: string) => {
      const s = await holding([poll(token, 0)]);
      const t = { s, set(patch: Partial<SessionState>) { t.s = { ...t.s, ...patch }; } };
      passSlowRead(t, 1000);
      return t.s.expected[0]?.passed;
    };
    expect(await pass('home')).toBeUndefined();
    expect(await pass('stat')).toBe(true);
  });

  it('a poll read that was still being written when the proof was complete does not hold M5 up', async () => {
    const s = await holding([], 'finish');
    const written = (cycle?: number) => reduce(CONFIG, { ...s, writing: { token: 'stat', purpose: 'poll', cycle, seq: 9 } }, { type: 'lineWritten', epoch: s.epoch, seq: 9, at: 1000 }).state.expected;
    expect(written(4)).toEqual([expect.objectContaining({ token: 'stat', late: true })]);
    // One that settles a lost M5 belongs to no cycle, and is waited for.
    expect(written()).toEqual([expect.objectContaining({ token: 'stat', late: false })]);
  });
});
