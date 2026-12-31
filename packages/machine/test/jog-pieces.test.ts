/**
 * Hold-jog pieces are sized from the speed the board runs them at (bench 201, 2026-12-30): at F1000 on an axis with
 * `fr` 300 the four queued pieces were 10 mm, two seconds of motion, instead of the 600 ms SAFETY §4.5b counts on.
 */
import { expect, it } from 'vitest';
import type { SessionIntent, SessionState } from '../src/index.ts';
import { holdPieceMm } from '../src/session/motion/jogSpeed.ts';
import { runUntil, writes } from './jobHarness.ts';
import { answers, connected, motionLines, realtimeNames, OK } from './motionHarness.ts';
import { probeHarness } from './probeHarness.ts';
import type { Harness } from './sessionHarness.ts';

const press = { owner: 'workspace', holdId: 'press-1' } as const;
const RENEW: SessionIntent = { intent: 'jog', renew: true, ...press };
const hold = (axes: { x?: 1 | -1; y?: 1 | -1 }, feed = 1000) => ({ intent: 'jog', axes, distanceMm: null, feed, ...press }) as const;
const board = (eeprom: Record<string, number>) => probeHarness({ eeprom });
const x = (h: Harness): number => h.device.snapshot().position[0] as number;
const pieces = (h: Harness, from: number) => writes(h).slice(from).filter((w) => w.includes('G91 G1'));
const lengths = (lines: readonly string[], axis = 'X') => lines.map((w) => Number(new RegExp(`${axis}(-?[\\d.]+)`).exec(w)?.[1]));

async function held(h: Harness, ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 100) {
    await h.run(100);
    expect(h.session.request(RENEW)).toEqual({ allowed: true });
  }
}

it('F1000 on an axis that runs at 300: pieces of 0.75 mm, and the axis keeps moving at its own speed', async () => {
  const h = await board({ xfr: 300 });
  const from = writes(h).length;
  expect(h.session.request(hold({ x: 1 }))).toEqual({ allowed: true });
  await held(h, 3000);
  const sent = pieces(h, from);
  expect(new Set(lengths(sent))).toEqual(new Set([0.75]));
  // Never more than four pieces, 3 mm, ahead of the machine.
  expect(sent.length * 0.75 - x(h)).toBeLessThanOrEqual(3 + 1e-6);
  expect(x(h)).toBeGreaterThan(11);
});

it('the port closes during the hold: at most the four queued pieces still run', async () => {
  const h = await board({ xfr: 300 });
  expect(h.session.request(hold({ x: 1 }))).toEqual({ allowed: true });
  await held(h, 1500);
  const at = x(h);
  h.endpoint.disconnect();
  await h.run(5000);
  expect(x(h) - at).toBeLessThanOrEqual(3 + 1e-6);
});

it('a diagonal is sized from its slowest axis', async () => {
  const h = await board({ xfr: 300, yfr: 1000 });
  const from = writes(h).length;
  expect(h.session.request(hold({ x: 1, y: -1 }))).toEqual({ allowed: true });
  await held(h, 1000);
  expect(new Set(lengths(pieces(h, from)))).toEqual(new Set([0.75]));
  expect(new Set(lengths(pieces(h, from), 'Y'))).toEqual(new Set([-0.75]));
});

it('the rates are read once, after the units and before any line that moves; the next press does not read again', async () => {
  const h = await board({ xfr: 300 });
  const from = writes(h).length;
  expect(h.session.request(hold({ x: 1 }))).toEqual({ allowed: true });
  await held(h, 500);
  const sent = writes(h).slice(from);
  const at = (text: string) => sent.findIndex((w) => w.includes(text));
  expect(at('"unit"')).toBeGreaterThanOrEqual(0);
  expect(at('"x"')).toBeGreaterThan(at('"unit"'));
  expect(at('G21')).toBeGreaterThan(at('"x"'));
  expect(at('G91 G1')).toBeGreaterThan(at('"x"'));
  h.session.request({ intent: 'feedhold', release: true });
  expect(await runUntil(h, () => h.session.state.motion === null)).toBe(true);
  await h.run(500);
  const again = writes(h).length;
  expect(h.session.request(hold({ x: 1 }))).toEqual({ allowed: true });
  await held(h, 500);
  expect(writes(h).slice(again).some((w) => w.includes('"x"'))).toBe(false);
  expect(new Set(lengths(pieces(h, again)))).toEqual(new Set([0.75]));
});

it('a step is one move of its full length, and reads nothing first', async () => {
  const h = await board({ xfr: 300 });
  const from = writes(h).length;
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 10, feed: 1000 })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null)).toBe(true);
  expect(lengths(pieces(h, from))).toEqual([10]);
  expect(writes(h).slice(from).some((w) => w.includes('"x"'))).toBe(false);
});

it.each([
  ['refused', '{"r":{"x":null},"f":[3,100,10]}', undefined],
  ['without a rate', '{"r":{"x":{"am":1,"tn":0,"tm":150}},"f":[3,0,10]}', undefined],
  ['with a rate of 0', '{"r":{"x":{"am":1,"fr":0}},"f":[3,0,10]}', undefined],
  ['in unknown units', '{"r":{"x":{"am":1,"fr":300}},"f":[3,0,10]}', '{"r":{"unit":null},"f":[3,100,10]}'],
])('an axis answer %s: nothing moves, and the press ends with the words Run already has', (_, group, unit) => {
  const d = connected();
  const mark = d.effects.length;
  expect(d.intent(hold({ x: 1 })).allowed).toBe(true);
  d.answer(answers({ x: group, ...(unit === undefined ? {} : { unit }) }), () => realtimeNames(d, mark).includes('feedhold'));
  expect(motionLines(d, mark).filter((l) => l.includes('G1 '))).toEqual([]);
  expect(realtimeNames(d, mark)).toEqual(['feedhold']);
  expect(d.state.motion?.refusal).toBe('Run could not check X travel. Try the jog again.');
});

it('no piece goes out while the read is unanswered, and letting go then sends none later', () => {
  const d = connected();
  const mark = d.effects.length;
  expect(d.intent(hold({ x: 1 })).allowed).toBe(true);
  d.answer(answers(), (token) => token === 'x');
  expect(d.writing).toBe('x');
  expect(motionLines(d, mark)).toEqual([]);
  expect(d.intent({ intent: 'feedhold', release: true }).allowed).toBe(true);
  d.written();
  d.line('{"r":{"x":{"am":1,"fr":300}},"f":[3,0,10]}');
  expect(d.state.motion?.phase).toBe('hold');
  expect(motionLines(d, mark).filter((l) => l.includes('G1 '))).toEqual([]);
});

it('a board in inches: its rate is converted', () => {
  const d = connected();
  const mark = d.effects.length;
  expect(d.intent(hold({ x: 1 })).allowed).toBe(true);
  d.answer(answers({ unit: '{"r":{"unit":0},"f":[3,0,10]}', x: '{"r":{"x":{"am":1,"fr":10}},"f":[3,0,10]}', gc: OK }), () => motionLines(d, mark).length > 1);
  // 10 in/min is 254 mm/min.
  expect(motionLines(d, mark)[1]).toContain('X0.635 ');
});

/** A session on 450.07 that has read its override factors and X's rate. */
function rated(feedFactor: number | null, patch: Partial<SessionState['values']> = {}): SessionState {
  const s = connected().state;
  const read = <T>(value: T, at = 1) => ({ value, at, status: 0 });
  return {
    ...s,
    identity: { ...s.identity, fb: 450.07 },
    overrides: { epoch: s.epoch, since: 0, nextRead: 0, pending: null, error: null },
    values: { ...s.values, x: { ...read({ am: 1, fr: 300 }), travelUnit: 1 }, ...(feedFactor === null ? {} : { mfo: read(feedFactor) }), ...patch },
  } as SessionState;
}

it.each([[1, 0.75], [0.5, 0.375], [1.5, 0.75], [null, 0.75]] as const)('a feed override of %s gives pieces of %s mm', (factor, mm) => {
  expect(holdPieceMm(rated(factor), { x: 1 }, 1000)).toBeCloseTo(mm, 9);
});

it('a requested speed below the axis rate still counts, and a newer read of the rate alone asks for the group again', () => {
  expect(holdPieceMm(rated(1), { x: 1 }, 100)).toBeCloseTo(0.25, 9);
  expect(holdPieceMm(rated(1, { xfr: { value: 200, at: 2, status: 0 } }), { x: 1 }, 1000)).toBe(0);
});
