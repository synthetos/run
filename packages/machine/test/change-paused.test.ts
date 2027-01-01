/**
 * Pause, Stop job or Spindle off while a change (a zero, an offset, a selected system, a position set by hand) is on
 * its way to the board: the board carries the change out, so what it changed is read back once the stop is complete.
 */
import { describe, expect, it } from 'vitest';
import { PAUSED_AT_REST, STOP_TEXT } from '@synthetos/safety';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { LOST_MS, boardIn, loseOne } from './droppedPressHarness.ts';
import { confirmFor, jobHarness, load, runUntil, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const UNPROVEN = { kind: 'failed', unverified: true, text: 'Position not verified.' };
const CHANGES = {
  'Set zero': [{ intent: 'setWorkZero', axes: ['x'] }, 'G10'],
  'G92 zero': [{ intent: 'tempOffset', axes: ['x'] }, 'G92 '],
  'Clear G92': [{ intent: 'tempOffset', clear: true }, 'G92.1'],
  'Select G55': [{ intent: 'selectCoordSystem', system: 2 }, 'G55'],
  'Set position': [{ intent: 'setMachinePosition', axes: ['x'] }, 'G28.3'],
} as const;
const STOPS = { Pause: { intent: 'feedhold' }, 'Stop job': { intent: 'stopJob' }, 'Spindle off': { intent: 'spindleOffNow' } } as const;
type Change = keyof typeof CHANGES;
type Stop = keyof typeof STOPS;
const changes = Object.keys(CHANGES) as Change[];
const stops = Object.keys(STOPS) as Stop[];
const PAIRS = changes.flatMap((change) => stops.map((stop) => ({ change, stop })));

/** By then both lines of a Set zero with a G92 on the board are written: G92.1, and the zero once that is answered. */
const BOTH_MS = 10;
const SWITCHES ={ __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60 };
const FILE = 'G21 G90\nG1 X135 F3000\nM30';

async function press(h: Harness, request: object, ms = 4000): Promise<void> {
  expect(h.session.request(request as never)).toEqual({ allowed: true });
  await h.run(ms);
}

/** X stands at 30 mm with its G55 zero there and a G92 at 20 mm, and a file is open that fits from here. */
async function opened(): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await press(h, { intent: 'jog', axes: { x: 1 }, distanceMm: 30, feed: 1000 });
  await press(h, { intent: 'selectCoordSystem', system: 2 });
  await press(h, { intent: 'setWorkZero', axes: ['x'] });
  await press(h, { intent: 'selectCoordSystem', system: 1 });
  await press(h, { intent: 'jog', axes: { x: -1 }, distanceMm: 10, feed: 1000 });
  await press(h, { intent: 'tempOffset', axes: ['x'] });
  await press(h, { intent: 'jog', axes: { x: 1 }, distanceMm: 10, feed: 1000 });
  await load(h, FILE);
  return h;
}

/** Every write from now on with the time since now. */
function timed(h: Harness): string[] {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  const from = h.clock.now();
  const out: string[] = [];
  h.endpoint.hostWrite = (bytes) => {
    out.push(`${Math.round(h.clock.now() - from)} ${new TextDecoder().decode(bytes).trim()}`);
    send(bytes);
  };
  return out;
}

const job = (h: Harness) => h.session.state.job;
const change = (h: Harness) => h.session.state.notices.change;

/** What the session holds is what the board says now, and what the open file was checked with. */
async function expectTrue(h: Harness): Promise<void> {
  expect(job(h)?.phase).toBe('ready');
  const held = ['ofs', 'g92', 'coor'].map((token) => h.session.state.values[token]?.value);
  const travel = job(h)?.report?.travel;
  expect(h.session.read(['ofs', 'g92', 'coor'])).toEqual({ allowed: true });
  await h.run(1000);
  expect(['ofs', 'g92', 'coor'].map((token) => h.session.state.values[token]?.value)).toEqual(held);
  await load(h, FILE);
  expect(travel).toBeDefined();
  expect(job(h)?.report?.travel).toEqual(travel);
}

describe.each(PAIRS)('$change, then $stop', ({ change: name, stop }) => {
  const [request, line] = CHANGES[name];

  it.each([0, 3, 10, 25, 40])('%s ms later: read back, and the open file is checked again', async (wait) => {
    const h = await opened();
    const from = writes(h).length;
    await press(h, request, wait);
    await press(h, STOPS[stop], 6000);
    const sent = writes(h).slice(from);
    // Set zero takes the G92 off first: stopped before the answer to that, the zero itself is never written.
    const early = name === 'Set zero' && wait < BOTH_MS;
    expect(sent.some((w) => w.startsWith(line))).toBe(!early);
    if (name === 'Set zero') expect(sent).toContain('G92.1');
    // No read tells a position set by hand from the one before.
    expect(change(h)).toMatchObject(name === 'Set position' || early ? UNPROVEN : { kind: 'done' });
    if (stop === 'Pause') expect(h.session.state.notices.motion?.text).toBe(PAUSED_AT_REST);
    expect(h.session.state.notices.motion?.text).not.toBe(STOP_TEXT.pausedIdle);
    await expectTrue(h);
  });

  it('the line was lost: not verified, and what the board has is read', async () => {
    const h = await opened();
    const lost = loseOne(h, (text) => text.startsWith(line));
    await press(h, request, name === 'Set zero' ? BOTH_MS : 3);
    expect(lost.lost).toBe(true);
    await press(h, STOPS[stop], 6000);
    expect(change(h)).toMatchObject(name === 'Select G55' ? { ...UNPROVEN, text: 'G55 was not selected. Press again.' } : UNPROVEN);
    await expectTrue(h);
  });

  it('the read-back is lost: not verified, Start refuses at once, and the file is checked again when the board answers', async () => {
    const h = await opened();
    await press(h, request, 3);
    await press(h, STOPS[stop], 0);
    const lost = loseOne(h, (text) => text === '{"ofs":null}');
    expect(await runUntil(h, () => change(h)?.kind === 'failed', 2 * LOST_MS)).toBe(true);
    expect(lost.lost).toBe(true);
    expect(change(h)).toMatchObject(UNPROVEN);
    expect(h.session.startJob([], confirmFor(h)).allowed).toBe(false);
    await h.run(8000);
    await expectTrue(h);
  });
});

/** The stop, with the time since its press in ms, as it was sent before any read-back followed it. */
const REST = ['0 !', '6 {"vel":null}', '12 {"qr":null}', '18 {"stat":null}', '24 {"hold":null}', '30 {"vel":null}', '36 {"qr":null}'];
const FULL = [...REST, '42 M5', '46 M9', '50 G90'];
const SENT: Readonly<Record<Stop, readonly string[]>> = { Pause: REST, 'Stop job': FULL, 'Spindle off': FULL };

it.each(stops)('%s goes out as before, and the reads only after its last answer', async (stop) => {
  const h = await opened();
  await press(h, CHANGES['G92 zero'][0], 10);
  const out = timed(h);
  await press(h, STOPS[stop], 6000);
  expect(out.slice(0, SENT[stop].length)).toEqual(SENT[stop]);
  expect(out[SENT[stop].length]).toMatch(/ \{"g92":null\}$/);
});

it.each(stops)('a new stop goes out at once during the reads after %s', async (stop) => {
  const h = await opened();
  await press(h, CHANGES['Select G55'][0], 3);
  await press(h, STOPS[stop], 0);
  expect(await runUntil(h, () => writes(h).at(-1) === '{"ofs":null}', 3000, 1)).toBe(true);
  const out = timed(h);
  await press(h, STOPS['Stop job'], 0);
  expect(out).toEqual(['0 !']);
  await h.run(8000);
  expect(writes(h)).toContain('M5');
  expect(h.session.state).toMatchObject({ motion: null, queue: [], overlays: [] });
  await expectTrue(h);
});

it('a read-back is lost under a new stop: the file is read again only after the last line of that stop', async () => {
  const h = await opened();
  await press(h, CHANGES['G92 zero'][0], 3);
  await press(h, STOPS.Pause, 0);
  loseOne(h, (text) => text === '{"ofs":null}');
  expect(await runUntil(h, () => writes(h).at(-1) === '{"g92":null}', 3000, 1)).toBe(true);
  expect(await runUntil(h, () => h.session.state.expected.some((e) => e.token === 'ofs'), 100, 1)).toBe(true);
  const from = writes(h).length;
  await press(h, STOPS['Stop job'], 12_000);
  const sent = writes(h).slice(from);
  expect(sent[0]).toBe('!');
  expect(sent.indexOf('{"x":null}')).toBeGreaterThan(sent.indexOf('G90'));
  expect(sent).toContain('M5');
  expect(change(h)).toMatchObject(UNPROVEN);
  await expectTrue(h);
});

/** When M5 went out, ms after Spindle off was pressed `wait` ms into the read-back of `name` that `stop` left. */
async function offDuringReads(name: Change, stop: Stop | undefined, wait: number): Promise<{ readonly m5: number; readonly h: Harness }> {
  const h = await opened();
  await press(h, CHANGES[name][0], name === 'Set zero' ? BOTH_MS : 3);
  if (stop !== undefined) await press(h, STOPS[stop], 0);
  expect(await runUntil(h, () => h.session.state.motion === null && change(h)?.kind === 'pending', 3000, 1)).toBe(true);
  await h.run(wait);
  expect(h.session.state.queue.some((q) => q.receipt !== undefined)).toBe(true);
  const out = timed(h);
  await press(h, STOPS['Spindle off'], 0);
  await h.run(6000);
  return { m5: Number(out.find((w) => w.endsWith(' M5'))?.split(' ')[0]), h };
}

describe.each(changes)('Spindle off while %s is read back', (name) => {
  const cases = [undefined, ...stops].flatMap((stop) => [1, 8, 15].map((wait) => ({ stop, wait })));
  it.each(cases)('$wait ms in, M5 waits for the line in flight only, and the change is still read back (stop before: $stop)', async ({ stop, wait }) => {
    const { m5, h } = await offDuringReads(name, stop, wait);
    expect(m5).toBeLessThanOrEqual(12);
    // No read tells a position set by hand from the one before.
    expect(change(h)).toMatchObject(name === 'Set position' && stop !== undefined ? UNPROVEN : { kind: 'done' });
    await expectTrue(h);
  });
});

describe.each(stops)('the count goes to 0, 0, 0 in Set position, then %s', (stop) => {
  it.each(Array.from({ length: 16 }, (_, i) => i * 4))('%s ms later: the board did not restart, and its zeros stay', async (wait) => {
    const h = await opened();
    const { zeros, check } = h.session.state.positionCount;
    await press(h, { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }, wait);
    await press(h, STOPS[stop], 6000);
    expect(h.session.state.live.mpo).toMatchObject({ x: 0, y: 0, z: 0 });
    expect(h.session.state.positionCount).toMatchObject({ zeros });
    expect(h.session.state.positionCount.check).toBe(check);
    expect(h.session.state.overlays).toEqual([]);
  });
});

const READ_BACK = ['{"g92":null}', '{"ofs":null}', '{"pos":null}'];

it.each(['refused', 'lost'])('M5 of the stop %s: the outputs are said to be on, and the change is not verified', async (how) => {
  const h = await opened();
  await press(h, CHANGES['G92 zero'][0], 3);
  if (how === 'lost') loseOne(h, (text) => text === 'M5');
  else (h.device as TinyGEdgeNextModel).injectRefusal(/^M5$/, 100, 1);
  await press(h, STOPS['Stop job'], 0);
  const from = writes(h).length;
  expect(await runUntil(h, () => h.session.state.motion === null, 8000, 1)).toBe(true);
  expect(change(h)).toMatchObject(UNPROVEN);
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'failed', outputsPending: true });
  expect(writes(h).slice(from).filter((w) => READ_BACK.includes(w))).toEqual([]);
  expect(h.session.startJob([], confirmFor(h)).allowed).toBe(false);
  await h.run(8000);
  await expectTrue(h);
});

it('the stop ends in a fault: no read-back and no prep read follows', async () => {
  const h = await opened();
  await press(h, CHANGES['G92 zero'][0], 3);
  await press(h, STOPS['Stop job'], 0);
  const from = writes(h).length;
  const send = h.endpoint.hostWrite;
  h.endpoint.hostWrite = () => {};
  expect(await runUntil(h, () => h.session.state.overlays.includes('FAULT'), 20_000)).toBe(true);
  h.endpoint.hostWrite = send;
  await h.run(8000);
  expect(h.session.state.overlays).toContain('FAULT');
  expect(writes(h).slice(from).filter((w) => READ_BACK.includes(w) || w === '{"x":null}')).toEqual([]);
});

it('a file whose job has ended keeps its result and is checked again', async () => {
  const h = await opened();
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  expect(await runUntil(h, () => job(h)?.phase === 'done', 60_000)).toBe(true);
  await h.run(3000);
  const before = job(h)?.report;
  await press(h, CHANGES['Set position'][0], 3);
  await press(h, STOPS.Pause, 6000);
  expect(change(h)).toMatchObject(UNPROVEN);
  expect(job(h)).toMatchObject({ phase: 'done', previousEnd: undefined });
  expect(job(h)?.report).not.toEqual(before);
});

it.each(['M5', 'M9'])('%s of a Spindle off during the read-back is lost: the file is no longer ready, and is checked again', async (line) => {
  const h = await opened();
  await press(h, CHANGES['G92 zero'][0], 3);
  await press(h, STOPS.Pause, 0);
  expect(await runUntil(h, () => h.session.state.motion === null && change(h)?.kind === 'pending', 3000, 1)).toBe(true);
  const lost = loseOne(h, (text) => text === line);
  await press(h, STOPS['Spindle off'], 0);
  expect(await runUntil(h, () => change(h)?.kind === 'failed', 2 * LOST_MS, 1)).toBe(true);
  expect(lost.lost).toBe(true);
  expect(change(h)).toMatchObject(UNPROVEN);
  expect(job(h)?.phase).toBe('loading');
  await h.run(8000);
  await expectTrue(h);
});

it.each([undefined, ...stops])('Set position forgets the work zeros of its axes only (stop: %s)', async (stop) => {
  const h = await opened();
  await press(h, { intent: 'setWorkZero', axes: ['x', 'y'] });
  expect(Object.keys(h.session.state.notices.workZeros?.[1] ?? {})).toEqual(['x', 'y']);
  await press(h, CHANGES['Set position'][0], 3);
  if (stop !== undefined) await press(h, STOPS[stop], 0);
  await h.run(6000);
  expect(h.session.state.notices.workZeros).toEqual({ 1: { y: expect.any(Number) } });
});

describe('Set position on an axis homed by its switches', () => {
  async function homed(): Promise<Harness> {
    const h = await boardIn('', SWITCHES);
    h.session.read(['x', 'y', 'z']);
    await h.run(1000);
    await press(h, { intent: 'home', axes: ['x', 'y', 'z'] }, 0);
    expect(await runUntil(h, () => h.session.state.base === 'IDLE_HOMED', 120_000, 50)).toBe(true);
    return h;
  }

  it.each(stops)('%s: the axis no longer counts as homed', async (stop) => {
    const h = await homed();
    await press(h, CHANGES['Set position'][0], 3);
    await press(h, STOPS[stop], 6000);
    expect(h.session.state.notices.homedAxes).toEqual(['y', 'z']);
    expect(h.session.state.base).toBe('IDLE_UNHOMED');
    expect(change(h)).toMatchObject(UNPROVEN);
  });
});
