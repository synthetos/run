/**
 * Spindle off at a breakpoint, then Resume (SAFETY H75). The job must not cut on with the spindle off: one Resume that
 * says "spindle on" sends the file's own M3 or M4 with its speed, and only then the next line.
 */
import { describe, expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { breakpointSpindle } from '../src/session/breakpointSpindle.ts';
import { onJobResume } from '../src/session/job/resume.ts';
import { EN_APPROVED, JOBS_RELEASE, jobHarness, runUntil, start, writes } from './jobHarness.ts';
import { ready, tx, withJob } from './jobLayerHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const RESUME: SessionIntent = { intent: 'resume', spindleRestart: true };
const PLAIN: SessionIntent = { intent: 'resume' };
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const owes = (h: Harness) => h.session.snapshot.job?.stop?.spindleOff;
const turns = (h: Harness) => h.device.snapshot().spindle;
/** What went out, without the reads and the line numbers. */
const sent = (h: Harness, from: number) => writes(h).slice(from).filter((w) => !w.startsWith('{')).map((w) => w.replace(/^N\d+ /, ''));
const starts = (h: Harness, from: number) => sent(h, from).filter((w) => /^M[34]\b/.test(w));

/** A job that waits at the breakpoint before file line `at`, and the write index there. */
async function waiting(lines: readonly string[], at: number): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await start(h, lines.join('\n'), [at]);
  expect(await runUntil(h, () => phase(h) === 'breakpoint', 20_000)).toBe(true);
  await h.run(300);
  return h;
}

/** The same, and the person presses Spindle off. */
async function off(lines: readonly string[], at: number, outputs?: 'spindle' | 'coolant'): Promise<{ h: Harness; from: number }> {
  const h = await waiting(lines, at);
  expect(h.session.request({ intent: 'spindleOffNow', ...(outputs === undefined ? {} : { outputs }) })).toEqual({ allowed: true });
  await h.run(300);
  return { h, from: writes(h).length };
}

const CUT = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'G1 X20', 'G1 X0', 'M5', 'M30'];
const before = (...next: string[]) => ['G21 G90', 'M3 S1000', 'G1 X2 F600', ...next, 'G1 X0', 'M30'];

describe('one Resume starts the spindle again', () => {
  it.each([['M3 S1000', 'cw'], ['M4 S1000', 'ccw']] as const)('%s, and only then the next line', async (line, spindle) => {
    const { h, from } = await off(CUT.map((l) => (l === 'M3 S1000' ? line : l)), 4, 'spindle');
    expect(turns(h)).toBe('off');
    expect(phase(h)).toBe('breakpoint');
    expect(owes(h)).toEqual({ spindle, speed: 1000, restartsSpindle: false });
    expect(h.session.request(RESUME)).toEqual({ allowed: true });
    expect(await runUntil(h, () => (h.session.state.live.vel ?? 0) > 0, 3000)).toBe(true);
    expect(turns(h)).toBe(spindle);
    expect(sent(h, from).slice(0, 2)).toEqual([line, 'G1 X20']);
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
    expect(starts(h, from)).toEqual([line]);
    expect(h.session.snapshot.job?.events.at(-2)?.text).toBe('Resumed from the breakpoint.');
  });

  it('a speed given on a line of its own counts, the last one before the stop', async () => {
    const { h } = await off(['G21 G90', 'S500', 'M3', 'G1 X2 F600', 'S1200', 'G1 X20', 'M30'], 6);
    expect(owes(h)).toEqual({ spindle: 'cw', speed: 1200, restartsSpindle: false });
  });

  it('a second press while it starts is refused: one M3', async () => {
    const { h, from } = await off(CUT, 4);
    expect(h.session.request(RESUME)).toEqual({ allowed: true });
    expect(h.session.request(RESUME)).toMatchObject({ allowed: false });
    await h.run(2);
    expect(h.session.request(RESUME)).toMatchObject({ allowed: false });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
    expect(starts(h, from)).toHaveLength(1);
  });

  it('at the next breakpoint nothing of it is left', async () => {
    const h = await jobHarness({ rxm: 1 });
    await start(h, CUT.join('\n'), [4, 5]);
    expect(await runUntil(h, () => phase(h) === 'breakpoint', 20_000)).toBe(true);
    expect(h.session.spindleOffNow()).toEqual({ allowed: true });
    await h.run(300);
    expect(h.session.request(RESUME)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.snapshot.job?.stop?.line === 5 && phase(h) === 'breakpoint', 20_000)).toBe(true);
    expect(owes(h)).toBeUndefined();
    expect(h.session.request(PLAIN)).toEqual({ allowed: true });
  });
});

describe('refused', () => {
  it('a Resume that does not say it starts the spindle, as a paired phone sends it', async () => {
    const { h, from } = await off(CUT, 4);
    expect(h.session.request(PLAIN)).toMatchObject({ allowed: false, reason: 'This job starts the spindle.', remedy: 'Confirm the spindle start.' });
    await h.run(1000);
    expect(sent(h, from)).toEqual([]);
    expect(phase(h)).toBe('breakpoint');
  });

  it('the speed is not known', async () => {
    const { h, from } = await off(['G21 G90', 'M3', 'G1 X2 F600', 'G1 X20', 'M30'], 4);
    expect(owes(h)).toEqual({ spindle: 'cw', speed: null, restartsSpindle: false });
    expect(h.session.request(RESUME)).toMatchObject({ allowed: false, reason: 'The spindle was on, but its speed is not known.', remedy: 'Stop the job and restart it from a line that sets the speed.' });
    await h.run(1000);
    expect(sent(h, from)).toEqual([]);
  });
});

describe('plain Resume, as before', () => {
  it('nobody switched the spindle off', async () => {
    const h = await waiting(CUT, 4);
    const from = writes(h).length;
    expect(owes(h)).toBeUndefined();
    expect(h.session.request(PLAIN)).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
    expect(sent(h, from)[0]).toBe('G1 X20');
  });

  it('the board reports it off and nobody pressed Spindle off: only the person\'s own Off counts', async () => {
    const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
    const listen = h.endpoint.onHostData.bind(h.endpoint);
    let report = (_: string): void => undefined;
    h.endpoint.onHostData = (receive) => {
      report = (line) => receive(new TextEncoder().encode(`${line}\n`));
      return listen(receive);
    };
    void h.session.connect(PORT);
    await h.run(3000);
    await start(h, CUT.join('\n'), [4]);
    expect(await runUntil(h, () => phase(h) === 'breakpoint', 20_000)).toBe(true);
    await h.run(300);
    expect(h.session.state.live.spe).toBe(1);
    const from = writes(h).length;
    report('{"sr":{"spe":0,"spc":0,"sps":0}}');
    await h.run(1000);
    expect(h.session.state.live.spe).toBe(0);
    expect(h.session.snapshot.job?.stop).toEqual({ kind: 'breakpoint', line: 4 });
    expect(h.session.request(PLAIN)).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
    expect(starts(h, from)).toEqual([]);
  });

  it('only the coolant was switched off: the spindle still turns', async () => {
    const { h } = await off(CUT, 4, 'coolant');
    expect(turns(h)).toBe('cw');
    expect(owes(h)).toBeUndefined();
    expect(h.session.request(PLAIN)).toEqual({ allowed: true });
  });

  it.each([
    ['the file had it off', ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'M5', 'G1 X20', 'M30'], 5],
    ['the file never had it on', ['G21 G90', 'G1 X2 F600', 'G1 X20', 'M30'], 3],
    ['the next line is M5', before('M5', 'G1 X20'), 4],
    ['the next line is M30', ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'M30'], 4],
  ] as const)('%s', async (_, lines, at) => {
    const { h, from } = await off(lines, at);
    expect(owes(h)).toBeUndefined();
    expect(h.session.request(PLAIN)).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
    expect(starts(h, from)).toEqual([]);
  });
});

it('the next line is the file\'s own M3: the button says so, and Run sends none of its own', async () => {
  const { h, from } = await off(before('M3 S2000', 'G1 X20'), 4);
  expect(owes(h)).toEqual({ spindle: 'cw', speed: 1000, restartsSpindle: true });
  expect(h.session.request(PLAIN)).toEqual({ allowed: true });
  expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
  expect(starts(h, from)).toEqual(['M3 S2000']);
});

it.each([
  ['the file turns it off, moves and turns it on', ['M5', 'G0 X1', 'M3 S2000', 'G1 X20'], true],
  ['it stops before it turns it on', ['M5', 'G0 X1', 'M0', 'M3 S2000', 'G1 X20'], undefined],
] as const)('%s: the button says what comes before the next stop, and Run sends no M3 of its own', async (_, next, follows) => {
  const { h, from } = await off(before(...next), 4);
  expect(owes(h)).toBeUndefined();
  expect(h.session.snapshot.job?.stop?.spindleFollows).toBe(follows);
  expect(h.session.request(PLAIN)).toEqual({ allowed: true });
  expect(await runUntil(h, () => ['done', 'programStop'].includes(phase(h) ?? ''), 20_000)).toBe(true);
  expect(starts(h, from)).toEqual(follows ? ['M3 S2000'] : []);
});

it('without a Spindle off the breakpoint says nothing of a later M3', async () => {
  const h = await waiting(before('M5', 'G0 X1', 'M3 S2000', 'G1 X20'), 4);
  expect(h.session.snapshot.job?.stop).toEqual({ kind: 'breakpoint', line: 4 });
});

it('an M0 follows before the next move: the spindle is on again there, as the file has it', async () => {
  const { h } = await off(before('M0', 'G1 X20'), 4);
  expect(h.session.request(RESUME)).toEqual({ allowed: true });
  expect(await runUntil(h, () => phase(h) === 'programStop', 5000)).toBe(true);
  expect(turns(h)).toBe('cw');
});

it('coolant switched off too: the spindle comes back, the coolant is left as the person set it', async () => {
  const { h, from } = await off(['G21 G90', 'M3 S1000', 'M8', 'G1 X2 F600', 'G1 X20', 'G1 X0', 'M5', 'M9', 'M30'], 5);
  expect(h.device.snapshot().coolant.flood).toBe(false);
  expect(h.session.request(RESUME)).toEqual({ allowed: true });
  expect(await runUntil(h, () => (h.session.state.live.vel ?? 0) > 0, 3000)).toBe(true);
  expect(sent(h, from).slice(0, 2)).toEqual(['M3 S1000', 'G1 X20']);
  expect(h.device.snapshot().coolant.flood).toBe(false);
});

it('the spindle\'s own Off leaves the coolant on, there and after Resume', async () => {
  const { h, from } = await off(['G21 G90', 'M3 S1000', 'M8', 'G1 X2 F600', 'G1 X20', 'G1 X0', 'M5', 'M9', 'M30'], 5, 'spindle');
  expect([turns(h), h.device.snapshot().coolant.flood]).toEqual(['off', true]);
  expect(h.session.request(RESUME)).toEqual({ allowed: true });
  expect(await runUntil(h, () => (h.session.state.live.vel ?? 0) > 0, 3000)).toBe(true);
  expect([turns(h), h.device.snapshot().coolant.flood]).toEqual(['cw', true]);
  expect(sent(h, from).slice(0, 2)).toEqual(['M3 S1000', 'G1 X20']);
});

it('Spindle on by hand at the breakpoint is refused, so the job stays the one that starts it', async () => {
  const { h } = await off(CUT, 4);
  expect(h.session.request({ intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 1000 })).toMatchObject({ allowed: false });
  expect(owes(h)).toBeDefined();
});

/** Resume pressed, then the other button `ms` later. */
async function pressedAfter(ms: number, press: 'feedhold' | 'stopJob'): Promise<{ h: Harness; from: number }> {
  const { h } = await off(CUT, 4);
  expect(h.session.request(RESUME)).toEqual({ allowed: true });
  await h.run(ms);
  const from = writes(h).length;
  expect(h.session[press]()).toEqual({ allowed: true });
  await h.run(2000);
  return { h, from };
}

const MOMENTS = Array.from({ length: 60 }, (_, i) => i * 5);

describe('another button right after the press', () => {
  it('Pause: no start of the spindle by a button that does not say so', async () => {
    const seen = new Set<string>();
    for (const ms of MOMENTS) {
      const { h, from } = await pressedAfter(ms, 'feedhold');
      const at = `${ms} ms: ${String(phase(h))}, spindle ${turns(h)}`;
      // Before the M3 went out: back at the breakpoint. After it: a pause with the spindle on.
      expect([`${ms} ms: breakpoint, spindle off`, `${ms} ms: paused, spindle cw`]).toContain(at);
      expect(sent(h, from).filter((w) => w !== '!')).toEqual([]);
      seen.add(String(phase(h)));
      const again = phase(h) === 'breakpoint' ? RESUME : PLAIN;
      expect(h.session.request(again)).toEqual({ allowed: true });
      expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
      expect(h.device.snapshot().position[0]).toBe(0);
    }
    expect(seen.has('paused')).toBe(true);
  }, 60_000);

  it('Pause while the M3 still waits behind a read: back at the breakpoint, and the next press starts it', async () => {
    const { h, from } = await off(CUT, 4);
    expect(h.session.read(['sys'])).toEqual({ allowed: true });
    expect(h.session.request(RESUME)).toEqual({ allowed: true });
    expect(h.session.state.queue.some((q) => q.intent === 'resume')).toBe(true);
    h.session.feedhold();
    expect(await runUntil(h, () => phase(h) === 'breakpoint', 3000)).toBe(true);
    expect(sent(h, from)).toEqual(['!']);
    expect(h.session.snapshot).toMatchObject({ base: 'PROGRAM_PAUSED', job: { message: 'Stopped at breakpoint · before line 4' } });
    expect(h.session.request(PLAIN)).toMatchObject({ allowed: false });
    expect(h.session.request(RESUME)).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
    expect(starts(h, from)).toHaveLength(1);
  });

  it('Stop job: the spindle ends off and nothing moves', async () => {
    for (const ms of MOMENTS) {
      const { h } = await pressedAfter(ms, 'stopJob');
      expect(await runUntil(h, () => phase(h) === 'stopped', 5000)).toBe(true);
      expect({ ms, spindle: turns(h), moving: h.device.snapshot().velocity }).toEqual({ ms, spindle: 'off', moving: 0 });
    }
  }, 60_000);
});

describe('the M3 goes wrong', () => {
  /** The board gets `answer` in the place of the M3 (null: nothing). */
  const inPlaceOfM3 = (h: Harness, answer: string | null): void => {
    const send = h.endpoint.hostWrite.bind(h.endpoint);
    let done = false;
    h.endpoint.hostWrite = (bytes) => {
      if (done || !new TextDecoder().decode(bytes).startsWith('M3')) return send(bytes);
      done = true;
      if (answer !== null) send(new TextEncoder().encode(`${answer}\n`));
    };
  };

  it.each([['refused', 'M99', /^The controller refused M3 S1000 \(status \d+\)\.$/], ['not answered', null, /^The controller did not answer M3 S1000 in time\.$/]] as const)('%s: back at the breakpoint with M5 sent, the card says why, and Resume tries again', async (_, answer, text) => {
    const { h, from } = await off(CUT, 4);
    inPlaceOfM3(h, answer);
    expect(h.session.request(RESUME)).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'breakpoint', 10_000)).toBe(true);
    await h.run(500);
    expect(sent(h, from)).toEqual(['M3 S1000', 'M5']);
    expect(h.session.snapshot.job?.message).toMatch(text);
    expect(owes(h)).toBeDefined();
    expect(await runUntil(h, () => h.session.request(RESUME).allowed, 5000, 100)).toBe(true);
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
  });
});

it.each([[0, []], [4, ['resume']]])('the board reports hold %i after a Pause there: Resume lets it go before the M3', async (hold, releases) => {
  const s = await ready();
  const r = tx(withJob({ ...s, base: 'PROGRAM_PAUSED', live: { ...s.live, hold } }, { phase: 'breakpoint', next: 2, acked: 2, stop: { kind: 'breakpoint', index: 2, spindleOff: { spindle: 'cw', speed: 1000, restartsSpindle: false } } }));
  expect(onJobResume(r.t, { intent: 'resume', spindleRestart: true }, 0)).toEqual({ allowed: true });
  expect(r.fx.filter((e) => e.kind === 'writeRealtime').map((e) => e.name)).toEqual(releases);
  expect(r.t.s.queue.filter((q) => q.purpose === 'motion').map((q) => q.line)).toEqual(['M3 S1000']);
});

it('read from the lines: words in one line, in any order, and a speed Run cannot send', () => {
  const line = (body: string, moves = false) => ({ body, motion: moves ? {} : null }) as never;
  const MOVE = line('G1 X2', true);
  expect(breakpointSpindle([line('G0 X1 S900 M4', true), MOVE], 1)).toEqual({ spindle: 'ccw', speed: 900, restartsSpindle: false });
  expect(breakpointSpindle([line('M03 S9999999'), MOVE], 1)).toMatchObject({ speed: null });
  expect(breakpointSpindle([line('M3 S10'), line('G4 P1'), line('G1 X3 M5', true)], 1)).toBeUndefined();
  expect(breakpointSpindle([line('M3 S10'), line('G4 P1'), line('M6 T2'), MOVE], 1)).toBeUndefined();
  expect(breakpointSpindle([line('M3 S10'), line('G4 P1')], 1)).toBeUndefined();
  expect(breakpointSpindle([line('M30'), MOVE], 1)).toBeUndefined();
});
