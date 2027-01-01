/**
 * A read that got no answer in time stays owed: its answer may still come, and is never taken for a later read's. The
 * board answers in the order the lines were written, so the answer to a later read of another name shows that it is
 * lost. Without that, every later read of the same name lost its answer to the one before, without end.
 *
 * At a program stop nothing else is read, so nothing but the session itself brings that proof.
 */
import { describe, expect, it } from 'vitest';
import { RT_PROBE_LINE } from '../src/index.ts';
import { jobHarness, runUntil, start, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const TOKENS = ['mpo', 'stat', 'hold', 'vel', 'qr', 'unit', 'dist', 'coor', 'ofs'];
/** How long an answer is waited for (types.ts, readAnswerMs), and a little more. */
const GIVEN_UP = 2100;
const get = (token: string) => `{"${token}":null}`;
const at = (h: Harness, token: string) => h.session.state.values[token]?.at ?? 0;

async function stopped(): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await start(h, 'G21 G90\nG1 X1 F600\nM0\nG1 X0\nM30');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'programStop', 20_000)).toBe(true);
  await h.run(1000);
  return h;
}

/** The board does not get the first `times` lines that `pick` names. */
function lose(h: Harness, times: number, pick: (line: string) => boolean): void {
  let left = times;
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (!pick(new TextDecoder().decode(bytes).trim()) || left-- <= 0) send(bytes); };
}

/** For `ms` from now the board gets nothing; then all of it, in order. */
function hold(h: Harness, ms: number): void {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  const held: Uint8Array[] = [];
  let holding = true;
  h.endpoint.hostWrite = (bytes) => { if (holding) held.push(bytes); else send(bytes); };
  h.clock.setTimeout(() => { holding = false; for (const bytes of held) send(bytes); }, ms);
}

/** Reads `token`; true when a value came for it. */
async function read(h: Harness, token: string): Promise<boolean> {
  const before = at(h, token);
  expect(h.session.read([token])).toEqual({ allowed: true });
  await h.run(GIVEN_UP);
  return at(h, token) > before;
}

describe.each(TOKENS)('%s', (token) => {
  it.each([1, 2])('%i answers lost in a row: the next read is answered, and so is the one after it', async (times) => {
    const h = await stopped();
    lose(h, times, (line) => line === get(token));
    for (let i = 0; i < times; i++) expect(await read(h, token)).toBe(false);
    const from = writes(h).length;
    expect([await read(h, token), await read(h, token)]).toEqual([true, true]);
    // At most one read of another name goes ahead, besides the running time that is read after each silence.
    const lines = writes(h).slice(from).filter((line) => line !== RT_PROBE_LINE);
    expect(lines.slice(-2)).toEqual([get(token), get(token)]);
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(h.session.state.expected).toEqual([]);
    expect(h.session.state.fault).toBeNull();
  });

  it('an answer 2.5 s late is not taken for the next read', async () => {
    const h = await stopped();
    const before = at(h, token);
    const from = writes(h).length;
    hold(h, 2500);
    expect(await read(h, token)).toBe(false);
    expect(h.session.read([token])).toEqual({ allowed: true });
    // The late answer is in, and the second read is only now written: nothing was made of the first.
    expect(await runUntil(h, () => writes(h).lastIndexOf(get(token)) > from + 1, 3000, 1)).toBe(true);
    expect(at(h, token)).toBe(before);
    expect(await runUntil(h, () => at(h, token) > before, 1000, 1)).toBe(true);
    expect(h.session.state.expected.filter((e) => e.token !== 'rt')).toEqual([]);
    expect(h.session.state.fault).toBeNull();
  });
});

it('Stop job ends when one of the polls that confirm its hold is lost', async () => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, 'G21 G90\nM3 S1000\nG1 X50 F600\nM5\nM30');
  expect(await runUntil(h, () => (h.session.snapshot.live.mpo.x as number) > 3, 20_000)).toBe(true);
  lose(h, 1, (line) => line === get('stat') && h.session.state.motion !== null);
  expect(h.session.request({ intent: 'stopJob' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'stopped', 10_000)).toBe(true);
});

describe.each(['stat', 'hold', 'vel', 'qr'])('one %s poll of a jog is lost', (token) => {
  async function jogging(): Promise<Harness> {
    const h = await jobHarness();
    lose(h, 1, (line) => line === get(token) && h.session.state.motion !== null);
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 600 })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.expected.some((e) => e.late), 5000, 1)).toBe(true);
    return h;
  }

  it('the jog ends', async () => {
    const h = await jogging();
    expect(await runUntil(h, () => h.session.state.motion === null, 5000)).toBe(true);
    expect(h.session.state.fault).toBeNull();
  });

  it('Stop job is confirmed', async () => {
    const h = await jogging();
    expect(h.session.request({ intent: 'stopJob' })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.motion === null, 8000)).toBe(true);
    expect(h.session.state.fault).toBeNull();
    expect(h.session.state.notices.motion?.kind).toBe('stopped');
  });
});

it('nothing lost: no extra read', async () => {
  const h = await stopped();
  const from = writes(h).length;
  for (const token of ['mpo', 'mpo', 'stat', 'stat']) await read(h, token);
  expect(writes(h).slice(from)).toEqual(['mpo', 'mpo', 'stat', 'stat'].map(get));
});

it('every name that could go ahead is owed too: the read goes out alone, as before', async () => {
  const h = await stopped();
  const others = ['stat', 'qr', 'vel', 'hold', 'unit'];
  h.endpoint.hostWrite = () => {};
  // Each of these is refused its answer; from the second round on a name is owed already.
  for (const token of others) await read(h, token);
  const from = writes(h).length;
  await read(h, 'unit');
  expect(writes(h).slice(from)).toEqual([get('unit')]);
});
