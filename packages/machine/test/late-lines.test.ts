/**
 * A G-code line whose answer is lost costs its own timeout once. Real board, 2026-12-31: Stop job was pressed before a
 * tool change's own M5, and the answer to the stop's own M5 was lost. From then on the answer to M9 was taken for M5's
 * late one, G90 waited its full 2 s, and no jog moved again: each `G21` waited 2 s although it had been answered.
 *
 * Two complete polls at rest prove that the board has no line left to answer.
 */
import { PHASE_2_RELEASE, withJobs } from '@synthetos/safety';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { describe, expect, it } from 'vitest';
import { onPollAnswered } from '../src/session/owedLines.ts';
import type { PolledValues, SessionState } from '../src/session/types.ts';
import { gcode, loseOne } from './droppedPressHarness.ts';
import { EN_APPROVED, runUntil, start, writes, zigzag } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** How long an answer is waited for (types.ts, readAnswerMs). */
const ANSWER_MS = 2000;
const CHANGE = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M5', 'M30'].join('\n');
const POLL = ['stat', 'hold', 'vel', 'qr'].map((token) => `{"${token}":null}`);

type Link = Harness & { readonly loseAnswers: (line: string, times?: number) => void; readonly delay: (ms: number) => void; readonly rewrite: (from: string, to: string) => void };

/** A connected session on a link that can lose the answers to a line the board did get, or hold everything it says. */
async function linked(rxm: 0 | 1 = 1): Promise<Link> {
  const h = harness('en', { device: { start: 'ready', rxm }, session: { manifest: EN_APPROVED, release: { ...withJobs(PHASE_2_RELEASE, 'staging'), feedAccounting: true } } });
  let losing = { line: '', left: 0 };
  let owed = 0;
  let until = 0;
  let swap: [string, string] = ['', ''];
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => {
    if (losing.left > 0 && new TextDecoder().decode(bytes).trim() === losing.line) {
      losing.left--;
      owed++;
    }
    send(bytes);
  };
  const listen = h.endpoint.onHostData.bind(h.endpoint);
  h.endpoint.onHostData = (listener) => {
    let text = '';
    const pass = (line: string) => {
      const wait = until - h.clock.now();
      if (wait > 0) h.clock.setTimeout(() => listener(new TextEncoder().encode(line)), wait);
      else listener(new TextEncoder().encode(line));
    };
    return listen((chunk) => {
      text += new TextDecoder().decode(chunk);
      for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
        const line = text.slice(0, end + 1).replace(...swap);
        text = text.slice(end + 1);
        if (owed > 0 && /^\{"r":\{("gc":[^}]*)?\}/.test(line)) owed--;
        else pass(line);
      }
    });
  };
  void h.session.connect(PORT);
  await h.run(3000);
  return { ...h, loseAnswers: (line, times = 1) => { losing = { line, left: times }; }, delay: (ms) => { until = h.clock.now() + ms; }, rewrite: (from, to) => { swap = [from, to]; } };
}

const givenUp = (h: Harness) => h.session.state.expected.some((e) => e.late);

/** The board does not get the first read after a line was given up. */
function losePoll(h: Harness): void {
  loseOne(h, (line) => line === POLL[0] && givenUp(h));
}

const idle = (h: Harness) => h.session.state.motion === null && h.session.state.job?.stopping !== true;
const x = (h: Harness) => h.session.snapshot.live.mpo.x as number;

/** Reply ordering alone never permits motion after an unanswered stop. */
async function recover(h: Harness, flush: boolean): Promise<void> {
  expect(h.session.state.fault?.cause).toBe('stopNotConfirmed');
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 }).allowed).toBe(false);
  if (flush) {
    expect(h.session.ackFault().allowed).toBe(false);
    expect(h.session.stopJob().allowed).toBe(true);
    await h.run(3000);
  }
  expect(h.session.ackFault().allowed).toBe(true);
  await h.run(2000);
  expect(h.session.state.fault).toBeNull();
  expect(await runUntil(h, () => h.session.state.base === 'CONNECTED_UNKNOWN', 8000)).toBe(true);
  expect(h.session.request({intent:'positionVerify'})).toEqual({allowed:true});
  await h.run(500);
}

/** A 1 mm jog that runs to its end without one missed answer. */
async function jogs(h: Harness): Promise<void> {
  const from = x(h);
  const sent = writes(h).length;
  const began = h.clock.now();
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null, 8000)).toBe(true);
  expect(h.clock.now() - began).toBeLessThan(ANSWER_MS);
  await h.run(500);
  expect(x(h)).toBeCloseTo(from + 1, 3);
  expect(writes(h).slice(sent)).not.toContain('!');
  expect(h.session.state).toMatchObject({ expected: [], fault: null });
}

describe.each([0, 1] as const)('rxm %i outside a job', (rxm) => {
  it.each(['M5', 'M9', 'G90'])('Stop job at a tool change, the answer to its own %s lost: one wait, and the next jog moves', async (line) => {
    const h = await linked(rxm);
    await start(h, CHANGE);
    const waiting = () => h.session.state.job?.phase === 'outputsOff' && h.session.state.queue.some((q) => q.line === 'M5');
    expect(await runUntil(h, waiting, 20_000, 1)).toBe(true);
    h.loseAnswers(line);
    const from = gcode(h).length;
    expect(h.session.stopJob()).toEqual({ allowed: true });
    expect(await runUntil(h, () => gcode(h).slice(from).includes(line), 5000, 1)).toBe(true);
    const began = h.clock.now();
    expect(await runUntil(h, () => idle(h), 12_000, 1)).toBe(true);
    expect(h.clock.now() - began).toBeLessThan(ANSWER_MS + 700);
    expect(gcode(h).slice(from).map((l) => l.split(' ')[0])).toEqual(['M5', 'M9', 'G90']);
    expect(h.session.state.notices.adviseEstop).toBe(line !== 'G90');
    await h.run(3000);
    await recover(h, true);
    await jogs(h);
    await jogs(h);
  });
});

/**
 * The recorded case, line by line (test board, 2026-12-31 19:20:08 to 19:20:59): its job file, Stop job pressed as the
 * tool change's first modes read went out, and three jogs 7, 13 and 19 s apart. The board answered M5, M9 and G90 within
 * 15 ms each; the answer to M5 did not reach Run. Recorded then: M9 2.0 s after M5, G90 2.0 s after M9, and for each jog
 * only `G21`, then `!` 2.0 s later.
 */
it('as recorded on the board: M9 and G90 follow the one wait at once, and all three jogs move', async () => {
  const h = await linked();
  await start(h, ['G21 G90 G17', 'M3 S1000', 'G1 X2 F120', 'T1 M6', 'G0 X0', 'M5', 'M30'].join('\n'));
  const lastMove = () => writes(h).findIndex((l) => l.endsWith('G1 X2 F120'));
  expect(await runUntil(h, () => lastMove() >= 0 && writes(h).slice(lastMove()).includes('{"unit":null}'), 20_000, 1)).toBe(true);
  h.loseAnswers('M5');
  const from = writes(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  const sentAt: number[] = [];
  for (const line of ['M5', 'M9', 'G90']) {
    expect(await runUntil(h, () => gcode(h).at(-1)?.split(' ')[0] === line, 5000, 1)).toBe(true);
    sentAt.push(h.clock.now());
  }
  const [m5 = 0, m9 = 0, g90 = 0] = sentAt;
  expect(m9 - m5).toBeGreaterThanOrEqual(ANSWER_MS);
  expect(m9 - m5).toBeLessThan(ANSWER_MS + 500);
  expect(g90 - m9).toBeLessThan(100);
  const stop = writes(h).slice(from);
  expect(stop.slice(stop.indexOf('M5'), stop.indexOf('M9') + 1)).toEqual(['M5', ...POLL, ...POLL, 'M9']);
  await h.run(500);
  // The lost row is retired, yet a fresh Stop is still required before acknowledgment.
  expect(h.session.state.expected.some(e => e.stopBarrier)).toBe(false);
  expect(h.session.state.unflushedLossEpoch).toBe(h.session.state.epoch);
  await recover(h, true);
  expect(h.session.state.unflushedLossEpoch).toBeUndefined();
  for (const pause of [7000, 13_000, 19_000]) {
    await h.run(pause);
    await jogs(h);
  }
});

it('the answer to M5 comes 2.3 s late: it is not taken for M9, and every line has its own answer', async () => {
  const h = await linked();
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => gcode(h).includes('M5'), 5000, 1)).toBe(true);
  h.delay(2300);
  expect(await runUntil(h, () => idle(h), 12_000, 1)).toBe(true);
  expect(gcode(h)).toEqual(['M5', 'M9', expect.stringContaining('G90')]);
  await h.run(3000);
  await recover(h, false);
  await jogs(h);
});

describe('outside a stop', () => {
  it('M5 lost and M9 refused: the refusal is that of M9', async () => {
    const h = await linked();
    h.loseAnswers('M5');
    (h.device as TinyGEdgeNextModel).injectRefusal(/^M9$/, 100, 1);
    expect(h.session.spindleOffNow()).toEqual({ allowed: true });
    await h.run(ANSWER_MS + 700);
    expect(h.session.state.notices.motion).toMatchObject({ kind: 'refused', text: expect.stringContaining('M9') as string });
  });

  it("Spindle off, the answer to M5 lost: M9 has its own answer, and the next jog moves", async () => {
    const h = await linked();
    h.loseAnswers('M5');
    expect(h.session.spindleOffNow()).toEqual({ allowed: true });
    await h.run(ANSWER_MS + 700);
    expect(gcode(h)).toEqual(['M5', 'M9']);
    expect(h.session.state.expected).toEqual([]);
    expect(h.session.state.fault).toBeNull();
    await jogs(h);
  });

  it("a tool change's own M5 lost ends the job, and the next jog moves", async () => {
    const h = await linked();
    await start(h, CHANGE);
    h.loseAnswers('M5');
    expect(await runUntil(h, () => h.session.state.job?.phase === 'failed', 20_000)).toBe(true);
    await h.run(3000);
    await jogs(h);
  });

  it('the units line of a jog lost: that jog ends, and the next one moves', async () => {
    const h = await linked();
    h.loseAnswers('G21');
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.motion === null, 8000)).toBe(true);
    expect(h.session.state.notices.motion?.kind).toBe('failed');
    // G21 is a jog line. The existing lost-travel rule latches FAULT and automatically flushes.
    expect(writes(h)).toContain('%');
    await recover(h, false);
    await h.run(500);
    await jogs(h);
  });

  it('a file can be started after it, and runs to its end', async () => {
    const h = await linked();
    h.loseAnswers('M9');
    expect(h.session.spindleOffNow()).toEqual({ allowed: true });
    await h.run(ANSWER_MS + 700);
    await start(h, zigzag(4));
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 20_000)).toBe(true);
    await h.run(1000);
    expect(h.session.state).toMatchObject({ expected: [], fault: null });
  });
});

describe('where nothing proves it', () => {
  /** M5 is lost and so is the first read that follows it: nothing was learned about M5. */
  async function unproven(): Promise<Link> {
    const h = await linked();
    h.loseAnswers('M5');
    expect(h.session.stopJob()).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.expected.some((e) => e.late && e.line === 'M5'), 8000, 1)).toBe(true);
    return h;
  }

  it('the rest of the stop still goes out when the reads get no answer either, and it says so', async () => {
    const h = await linked();
    h.loseAnswers('M5');
    losePoll(h);
    expect(h.session.stopJob()).toEqual({ allowed: true });
    expect(await runUntil(h, () => idle(h), 15_000, 1)).toBe(true);
    expect(gcode(h)).toEqual(['M5', 'M9', expect.stringContaining('G90')]);
    expect(h.session.state.notices).toMatchObject({ adviseEstop: true, motion: { kind: 'failed' } });
    await h.run(3000);
    await recover(h, true);
    await jogs(h);
  });

  /** Spindle off, with the answer to its M9 lost, and the read that follows: nothing settles the M9. */
  async function unsettled(h: Link): Promise<void> {
    h.loseAnswers('M9');
    losePoll(h);
    expect(h.session.spindleOffNow()).toEqual({ allowed: true });
    await h.run(2 * ANSWER_MS + 700);
    expect(h.session.state.expected).toContainEqual(expect.objectContaining({ line: 'M9', late: true }));
  }

  it('Resume at a tool change waits until it is settled; the next press goes on', async () => {
    const h = await linked();
    await start(h, CHANGE);
    expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 20_000)).toBe(true);
    await h.run(500);
    await unsettled(h);
    const resume = () => h.session.request({ intent: 'resume', spindleRestart: true });
    const from = gcode(h).length;
    expect(resume()).toMatchObject({ allowed: false, reason: 'The controller is still answering.' });
    expect(resume()).toMatchObject({ allowed: false });
    expect(h.session.state.queue.filter((q) => q.purpose === 'poll').length).toBe(2 * POLL.length);
    await h.run(500);
    expect(gcode(h).slice(from)).toEqual([]);
    expect(h.session.state.expected).toEqual([]);
    expect(resume()).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 20_000)).toBe(true);
  });

  it('Start settles it first', async () => {
    const h = await linked();
    await unsettled(h);
    await start(h, zigzag(4));
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 20_000)).toBe(true);
  });

  it('Start does not send the job when the board is not shown at rest, and says why', async () => {
    const h = await linked();
    await unsettled(h);
    h.rewrite('"vel":0.00', '"vel":1.00');
    await start(h, zigzag(4));
    expect(await runUntil(h, () => h.session.state.job?.phase === 'failed', 20_000)).toBe(true);
    expect(h.session.state.job?.message).toBe('The job did not start: the board did not answer in time.');
    expect(gcode(h)).toEqual(['M5', 'M9']);
  });

  it('a silent board gets every line of the stop, each once', async () => {
    const h = await unproven();
    h.endpoint.hostWrite = () => {};
    expect(await runUntil(h, () => idle(h), 15_000, 1)).toBe(true);
    expect(gcode(h)).toEqual(['M5', 'M9', expect.stringContaining('G90')]);
    // The one poll that got no answer is not tried again before G90.
    const lines = writes(h);
    expect(lines.indexOf('M9') + 1).toBe(lines.findIndex((l) => l.startsWith('G90')));
    expect(h.session.state.notices).toMatchObject({ adviseEstop: true, motion: { kind: 'failed' } });
  });
});

// The M5 and M9 the board accepted at an M0 wait in the planner until Resume, so it is not empty there.
it.each(['M5', 'M9'])('Spindle off at a program stop, the answer to %s lost: Resume goes on and the job is finished', async (line) => {
  const h = await linked();
  await start(h, ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'M0', 'G1 X0', 'M5', 'M30'].join('\n'));
  expect(await runUntil(h, () => h.session.state.job?.phase === 'programStop', 20_000)).toBe(true);
  await h.run(500);
  h.loseAnswers(line);
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  await h.run(ANSWER_MS + 700);
  expect(h.session.state.expected).toEqual([]);
  expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 20_000)).toBe(true);
});

describe('what counts as the proof', () => {
  const AT_REST: PolledValues = { stat: 3, hold: 0, vel: 0, qr: 32 };

  /** What is still owed after `polls` were answered, on a board whose M5 was given up. */
  async function owedAfter(polls: readonly (PolledValues | null)[]): Promise<number> {
    const { state } = (await linked()).session;
    const t = {
      s: { ...state, expected: [{ token: 'gc', purpose: 'motion' as const, line: 'M5', late: true }] } as SessionState,
      set(patch: Partial<SessionState>) { this.s = { ...this.s, ...patch }; },
    };
    for (const p of polls) onPollAnswered(t, p);
    return t.s.expected.length;
  }

  it.each([
    ['two at rest in a row', [AT_REST, AT_REST], 0],
    ['one at rest', [AT_REST], 1],
    ['two at rest, not in a row: one incomplete between them', [AT_REST, null, AT_REST], 1],
    ['two at rest, not in a row: one moving between them', [AT_REST, { ...AT_REST, vel: 1 }, AT_REST], 1],
    ['12 planner buffers free', [{ ...AT_REST, qr: 12 }, { ...AT_REST, qr: 12 }], 0],
    ['11 planner buffers free', [{ ...AT_REST, qr: 11 }, { ...AT_REST, qr: 11 }], 1],
    ['a cycle that runs', [{ ...AT_REST, stat: 5 }, { ...AT_REST, stat: 5 }], 1],
    ['a hold', [{ ...AT_REST, stat: 6 }, { ...AT_REST, stat: 6 }], 1],
  ] as const)('%s', async (_, polls, owed) => {
    expect(await owedAfter(polls)).toBe(owed);
  });
});

it('nothing lost: no extra read before the lines of a stop', async () => {
  const h = await linked();
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => idle(h), 8000, 1)).toBe(true);
  const lines = writes(h);
  expect(lines.slice(lines.indexOf('M5'), lines.indexOf('M5') + 3)).toEqual(['M5', 'M9', expect.stringContaining('G90')]);
});
