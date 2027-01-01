/**
 * A Stop job whose read gets no answer. Test board, 2026-12-31: a read was lost 0.7 s before the press at a tool change,
 * and M5 went out 1.34 s after it, because the stop's next read waited for the lost one's 2 s.
 */
import { describe, expect, it } from 'vitest';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const CHANGE = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M5', 'M30'].join('\n');
const LONG = ['G21 G90', 'M3 S1000', 'G1 X60 F1200', 'G1 X0', 'G1 X60', 'G1 X0', 'M30'].join('\n');
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const get = (token: string) => `{"${token}":null}`;

interface Wire { readonly at: number; readonly line: string; readonly velocity: number }
interface Link extends Harness {
  readonly wire: Wire[];
  /** The next writes the board never gets, each once. `all`: it gets no line any more, only `!` and `%`. */
  readonly lose: (...lines: string[]) => void;
  /** Everything the board says from now on arrives this much later. */
  readonly slow: (ms: number) => void;
  /** The next answer to a read of `token` arrives damaged. */
  readonly damage: (token: string) => void;
}

async function linked(rxm: 0 | 1 = 1): Promise<Link> {
  const h = harness('en', { device: { start: 'ready', rxm }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  const wire: Wire[] = [];
  let losing: string[] = [];
  let delay = 0;
  let damaged = '';
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => {
    const line = new TextDecoder().decode(bytes).trim();
    wire.push({ at: h.clock.now(), line, velocity: h.device.snapshot().velocity });
    if (losing[0] === 'all' && line.length > 1) return;
    if (!losing.includes(line)) return send(bytes);
    losing.splice(losing.indexOf(line), 1);
  };
  const listen = h.endpoint.onHostData.bind(h.endpoint);
  h.endpoint.onHostData = (listener) => {
    let text = '';
    return listen((chunk) => {
      text += new TextDecoder().decode(chunk);
      for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
        let line = text.slice(0, end + 1);
        text = text.slice(end + 1);
        if (damaged !== '' && line.startsWith(`{"r":{"${damaged}":`)) {
          line = line.replace('"r":{', '"r":{{');
          damaged = '';
        }
        const bytes = new TextEncoder().encode(line);
        if (delay > 0) h.clock.setTimeout(() => listener(bytes), delay);
        else listener(bytes);
      }
    });
  };
  void h.session.connect(PORT);
  await h.run(3000);
  return { ...h, wire, lose: (...lines) => { losing = lines; }, slow: (ms) => { delay = ms; }, damage: (token) => { damaged = token; } };
}

const owed = (h: Harness, token: string) => h.session.state.expected.some((e) => e.token === token && !e.late);

const wrote = (h: Link, from: number, line: string) => h.wire.slice(from).some((w) => w.line === line);

/** Presses Stop job: the time to `line`, and everything written from the press on. */
async function stop(h: Link, line = 'M5'): Promise<{ readonly ms: number; readonly wire: () => readonly Wire[] }> {
  const from = h.wire.length;
  const pressed = h.clock.now();
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await runUntil(h, () => wrote(h, from, line), 6000, 1);
  return { ms: (h.wire.slice(from).find((w) => w.line === line)?.at ?? Infinity) - pressed, wire: () => h.wire.slice(from) };
}

/** M5 and M9 went out once, with the machine at rest, and nothing is left of the stop. */
async function expectStopped(h: Link, wire: () => readonly Wire[]): Promise<void> {
  expect(await runUntil(h, () => phase(h) === 'stopped', 4000)).toBe(true);
  expect(wire().filter((w) => /^M\d/.test(w.line)).map(({ line, velocity }) => ({ line, velocity }))).toEqual([{ line: 'M5', velocity: 0 }, { line: 'M9', velocity: 0 }]);
  expect(h.session.state).toMatchObject({ motion: null, fault: null });
  expect(h.device.snapshot().spindle).toBe('off');
  await h.run(9000); // the modes read afterwards, at up to 400 ms each
  expect(h.session.state).toMatchObject({ expected: [], queue: [], overlays: [], fault: null });
}

/** Waits at the tool change for its spindle to be off, a read of it lost since `since` ms. */
async function lostBefore(h: Link, token: string, since: number): Promise<void> {
  await start(h, CHANGE);
  // Lost from before the read is written: it goes on the wire in the same step in which the phase changes.
  expect(await runUntil(h, () => phase(h) === 'draining', 20_000, 1)).toBe(true);
  h.lose(get(token));
  expect(await runUntil(h, () => phase(h) === 'outputsOff' && owed(h, token), 20_000, 1)).toBe(true);
  await h.run(since);
  expect({ phase: phase(h), owed: owed(h, token) }).toEqual({ phase: 'outputsOff', owed: true });
}

async function running(h: Link): Promise<void> {
  await start(h, LONG);
  expect(await runUntil(h, () => h.device.snapshot().velocity > 600, 10_000)).toBe(true);
}

it.each([0, 50, 99, 100, 700, 1900])('the board\'s own case: a read lost %i ms before the press', async (since) => {
  const h = await linked();
  await lostBefore(h, 'unit', since);
  const { ms, wire } = await stop(h);
  expect(ms).toBeLessThan(300);
  await expectStopped(h, wire);
});

describe.each([0, 1] as const)('while the job moves, rxm %i', (rxm) => {
  it.each(['unit', 'dist', 'stat', 'hold', 'vel', 'qr'])('the stop\'s own %s read is lost', async (token) => {
    const h = await linked(rxm);
    await running(h);
    const whole = await linked(rxm);
    await running(whole);
    const { ms: undisturbed } = await stop(whole);
    h.lose(get(token));
    const { ms, wire } = await stop(h);
    expect(ms).toBeLessThan(undisturbed + 350);
    await expectStopped(h, wire);
  });

  it('two reads in a row are lost', async () => {
    const h = await linked(rxm);
    await running(h);
    h.lose(get('stat'), get('hold'));
    const { wire } = await stop(h);
    await expectStopped(h, wire);
  });

  it.each(['stat', 'qr'])('the %s read after `%%` is lost', async (token) => {
    const h = await linked(rxm);
    await running(h);
    const from = h.wire.length;
    expect(h.session.stopJob()).toEqual({ allowed: true });
    expect(await runUntil(h, () => wrote(h, from, '%'), 3000, 1)).toBe(true);
    h.lose(get(token));
    const flushed = h.clock.now();
    expect(await runUntil(h, () => wrote(h, from, 'M5'), 3000, 1)).toBe(true);
    expect(h.clock.now() - flushed).toBeLessThan(500);
    await expectStopped(h, () => h.wire.slice(from));
  });

  it.each([110, 150, 250, 400])('every answer takes %i ms: the stop is proven all the same', async (ms) => {
    const h = await linked(rxm);
    await running(h);
    h.slow(ms);
    const { wire } = await stop(h);
    await expectStopped(h, wire);
  });
});

it.each(['stat', 'hold', 'qr'])('the answer to the %s read is damaged', async (token) => {
  const h = await linked();
  await running(h);
  h.damage(token);
  const { wire } = await stop(h);
  await expectStopped(h, wire);
});

it('a slow answer still counts, and the read that went past it keeps its own time', async () => {
  const h = await linked();
  h.slow(150);
  expect(h.session.stopJob()).toEqual({ allowed: true });
  let most = 0;
  expect(await runUntil(h, () => {
    most = Math.max(most, h.session.state.expected.length);
    return h.session.state.motion === null;
  }, 6000, 1)).toBe(true);
  expect(most).toBe(2);
  expect(h.session.state).toMatchObject({ overlays: [], fault: null });
});

it('slow answers: M5 does not wait for polls that were asked for in advance', async () => {
  const h = await linked();
  await start(h, CHANGE);
  expect(await runUntil(h, () => phase(h) === 'toolChange', 20_000)).toBe(true);
  h.slow(130);
  const { ms, wire } = await stop(h);
  // One at a time these ten reads took 1350 ms.
  expect(ms).toBeLessThan(1200);
  await expectStopped(h, wire);
});

it('slow answers: two whole polls asked for after `%` come before M5', async () => {
  const h = await linked();
  await running(h);
  h.slow(130);
  const { wire } = await stop(h);
  const lines = wire().map((w) => w.line);
  const after = lines.slice(lines.indexOf('%'), lines.indexOf('M5'));
  const whole = ['stat', 'hold', 'vel', 'qr'].map(get).join(' ');
  expect(after.join(' ').split(whole).length - 1).toBe(2);
  await expectStopped(h, wire);
});

it('a board that is silent: no M5 without the proof, the link is stale after the same 2 s, and the stop is not confirmed', async () => {
  const h = await linked();
  await running(h);
  h.device.setReportSuppression(true);
  h.lose('all');
  const from = h.wire.length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(1950);
  expect(h.session.state.overlays).not.toContain('STALE');
  // The first read, and the one that went past it.
  expect(h.wire.slice(from).map((w) => w.line).filter((w) => w !== '!')).toEqual([get('unit'), get('dist')]);
  await h.run(60);
  expect(h.session.state.overlays).toContain('STALE');
  // Both are given up together, so the next read does not wait for the second one.
  expect(h.session.state.expected.filter((e) => e.late).map((e) => e.token)).toEqual(['unit', 'dist']);
  await h.run(1300);
  expect(h.session.state.fault?.cause).toBe('stopNotConfirmed');
  expect(h.wire.slice(from).some((w) => /^M\d/.test(w.line))).toBe(false);
});

it('a read of someone else is not passed', async () => {
  const h = await linked();
  h.lose(get('sys'));
  expect(h.session.read(['sys'])).toEqual({ allowed: true });
  await h.run(700);
  const { ms } = await stop(h, get('stat'));
  expect(ms).toBeGreaterThan(1200);
});

it('a hold that is no Stop job passes nothing', async () => {
  const h = await linked();
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 50, feed: 600 })).toEqual({ allowed: true });
  await h.run(1000);
  h.lose(get('stat'));
  const from = h.wire.length;
  h.session.feedhold();
  await h.run(1000);
  expect(h.session.state.motion).toMatchObject({ phase: 'hold', reason: 'pause' });
  expect(h.wire.slice(from).filter((w) => w.line === get('hold'))).toEqual([]);
});
