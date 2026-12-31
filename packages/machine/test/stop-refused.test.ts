/** A full stop whose M5 or M9 the board refuses: the outputs may still be on, so it never says they are off (H74's words). */
import { expect, it } from 'vitest';
import { STOP_TEXT } from '@synthetos/safety';
import { snapshotOf } from '../src/index.ts';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { jobHarness, runUntil, start, zigzag } from './jobHarness.ts';
import { answers, connected, motionLines, num } from './motionHarness.ts';
import { gcode, loseOne } from './droppedPressHarness.ts';
import type { Driver } from './sessionDriver.ts';

const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
const REFUSED = '{"r":{},"f":[3,100,10]}';
const held = { stat: num('stat', 6), hold: num('hold', 6), vel: num('vel', 0), qr: num('qr', 20) };

/** Stop job, with the lines in `refused` answered with status 100 and every other one with 0. */
function stopRefusing(d: Driver, refused: readonly string[]): void {
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  for (let i = 0; i < 80 && d.state.motion !== null; i++) {
    const line = d.state.writing?.line;
    if (d.writing === undefined) d.fire('motion');
    else if (line === undefined || !refused.includes(line)) d.answer(answers(), () => d.state.motion === null || d.state.writing?.line !== line);
    else {
      d.written();
      d.line(REFUSED);
    }
  }
  expect(d.state.motion).toBeNull();
}

it.each([
  ['M5', ['M5'], MAY_BE_ON],
  ['M9', ['M9'], MAY_BE_ON],
  ['M5 and M9', ['M5', 'M9'], MAY_BE_ON],
  ['only G90', ['G90'], STOP_TEXT.stopped],
] as const)('%s refused: every closing line goes out, and it says what is known', (_, refused, text) => {
  const d = connected();
  stopRefusing(d, refused);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.notices.motion).toMatchObject({ kind: text === MAY_BE_ON ? 'failed' : 'stopped', text });
});

it('moves Run did not send, with M5 refused: Stop job stays offered', () => {
  const d = connected(held);
  stopRefusing(d, ['M5']);
  expect(d.state.notices.motion).toMatchObject({ kind: 'failed', outputsPending: true });
  expect(snapshotOf(d.state, d.config).canStopOrphan).toBe(true);
});

it('Stop job while a work zero is being set, with M5 refused: M9 still goes out, and it says what is known', () => {
  const d = connected();
  expect(d.intent({ intent: 'setWorkZero', axes: ['x'] }).allowed).toBe(true);
  expect(d.state.motion?.op).toBe('change');
  stopRefusing(d, ['M5']);
  expect(motionLines(d).slice(-3)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.notices.motion).toMatchObject({ kind: 'failed', text: MAY_BE_ON });
});

it('Stop job while a work zero is being set, and the zero is refused: the stop goes on to M5 and M9', () => {
  const d = connected();
  d.intent({ intent: 'setWorkZero', axes: ['x'] });
  stopRefusing(d, ['G10 L20 P1 X0']);
  expect(motionLines(d)).toEqual(['G10 L20 P1 X0', 'M5', 'M9', 'G90']);
  expect(d.state.notices.motion).toMatchObject({ kind: 'stopped', text: STOP_TEXT.stopped });
});

// Status 13 (buffer full): a zero line is written again a moment later, but not once its press was stopped.
it.each(['before', 'after'] as const)('Stop job pressed %s the answer "buffer full" to a work zero: the zero is not written again', async (when) => {
  const h = await jobHarness();
  (h.device as TinyGEdgeNextModel).injectRefusal(/^G10/, 13, 1);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x'] })).toEqual({ allowed: true });
  const answered = () => h.session.state.motion?.retryAt != null;
  const written = () => h.session.state.expected.some((e) => e.line?.startsWith('G10'));
  expect(await runUntil(h, when === 'after' ? answered : written, 2000, 1)).toBe(true);
  // The board gets one poll of the stop 700 ms late, so the stop still waits for rest when the zero is due again (500 ms).
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  const poll = loseOne(h, (line) => line === '{"hold":null}');
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(700);
  expect(poll.lost).toBe(true);
  send(new TextEncoder().encode('{"hold":null}\n'));
  expect(await runUntil(h, () => h.session.state.motion === null, 8000)).toBe(true);
  await h.run(2000);
  expect(gcode(h)).toEqual(['G10 L20 P1 X0', 'M5', 'M9', 'G90']);
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'stopped', text: STOP_TEXT.stopped });
});

it.each([1, 2, 3])('Stop job while a work zero is on its attempt %i of 3, and the board is full again: the whole stop goes out', async (attempt) => {
  const h = await jobHarness();
  (h.device as TinyGEdgeNextModel).injectRefusal(/^G10/, 13, 3);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x'] })).toEqual({ allowed: true });
  const written = () => h.session.state.motion?.attempts === attempt && h.session.state.expected.some((e) => e.line?.startsWith('G10'));
  expect(await runUntil(h, written, 5000, 1)).toBe(true);
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null, 8000)).toBe(true);
  await h.run(2000);
  expect(gcode(h)).toEqual([...Array.from({ length: attempt }, () => 'G10 L20 P1 X0'), 'M5', 'M9', 'G90']);
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'stopped', text: STOP_TEXT.stopped });
});

it.each(['M5', 'M9'])('a running job, with %s refused: the job ends and does not say they are off', async (line) => {
  const h = await jobHarness();
  await start(h, zigzag(200));
  await h.run(500);
  (h.device as TinyGEdgeNextModel).injectRefusal(new RegExp(`^${line}$`), 100, 1);
  const from = gcode(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.stopping === false && h.session.state.motion === null, 12_000)).toBe(true);
  expect(gcode(h).slice(from).filter((l) => !l.startsWith('N'))).toEqual(['M5', 'M9', 'G90']);
  expect(h.session.state.job).toMatchObject({ phase: 'stopped', message: MAY_BE_ON });
  expect(h.session.state.notices).toMatchObject({ adviseEstop: true, motion: { kind: 'failed', text: MAY_BE_ON } });
});
