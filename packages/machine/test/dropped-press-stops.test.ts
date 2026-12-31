/** What a stop queued goes out also when a line got no answer or a FAULT latched, and what it says is true. */
import { expect, it } from 'vitest';
import { STOP_TEXT } from '@synthetos/safety';
import { snapshotOf } from '../src/index.ts';
import { jobHarness, runUntil, start, zigzag } from './jobHarness.ts';
import { answers, connected, motionLines, num, realtimeNames, req } from './motionHarness.ts';
import { LOST_MS, boardIn, gcode, loseOne, lostRead } from './droppedPressHarness.ts';
import type { Driver } from './sessionDriver.ts';

const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
const UNEXPECTED = '{"r":{"bogus":1},"f":[3,0,10]}';
const held = { stat: num('stat', 6), hold: num('hold', 6), vel: num('vel', 0), qr: num('qr', 20) };

/** A Stop job whose closing lines are queued: M5 is being written. */
function closing(d: Driver): void {
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  for (let i = 0; i < 40 && d.state.writing?.line !== 'M5'; i++) {
    d.answer(answers(), (token) => token === 'gc');
    if (d.writing === undefined) d.fire('motion');
  }
  expect(d.state.writing?.line).toBe('M5');
}

/** Answers every line but `lost`. G-code answers name no line, so the next one is taken for the lost one's, and the last times out. */
function finishWithout(d: Driver, lost: readonly string[]): void {
  for (let i = 0; i < 10 && d.state.motion !== null; i++) {
    const line = String(d.state.writing?.line);
    if (d.writing === undefined) d.fire('answer');
    else if (!lost.includes(line)) d.answer(answers(), () => d.state.motion === null || d.state.writing?.line !== line);
    else {
      d.written();
      d.fire('answer');
    }
  }
}

it.each([
  ['M5', ['M5'], MAY_BE_ON, true],
  ['M9', ['M9'], MAY_BE_ON, true],
  ['every line', ['M5', 'M9', 'G90'], MAY_BE_ON, true],
  ['only G90', ['G90'], STOP_TEXT.stopped, false],
] as const)('a full stop with %s unanswered still writes M5, M9 and G90, ends, and says what is known', (_, lost, text, advise) => {
  const d = connected();
  closing(d);
  finishWithout(d, lost);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.motion).toBeNull();
  expect(d.state.queue).toEqual([]);
  expect(d.state.notices.motion?.text).toBe(text);
  expect(d.state.notices.adviseEstop || !advise).toBe(true);
});

it('a full stop of moves Run did not send, with M5 unanswered: Stop job stays offered', () => {
  const d = connected(held);
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  closing(d);
  finishWithout(d, ['M5']);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.notices.motion).toMatchObject({ kind: 'failed', text: MAY_BE_ON, outputsPending: true });
  expect(snapshotOf(d.state, d.config).canStopOrphan).toBe(true);
});

it('Stop job of a running job whose M5 the board never gets: M9 and G90 go out and the job is not left stopping', async () => {
  const h = await jobHarness();
  await start(h, zigzag(200));
  await h.run(500);
  loseOne(h, (line) => line === 'M5');
  const from = gcode(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.stopping === false && h.session.state.motion === null, 12_000)).toBe(true);
  expect(gcode(h).slice(from).filter((l) => !l.startsWith('N'))).toEqual(['M5', 'M9', 'G90']);
  expect(h.session.state.job).toMatchObject({ phase: 'stopped', message: MAY_BE_ON });
  expect(h.session.state.notices).toMatchObject({ adviseEstop: true, motion: { kind: 'failed', text: MAY_BE_ON } });
});

it('Spindle off behind a lost read: M5 and M9 both go out', async () => {
  const h = await boardIn('');
  await lostRead(h);
  expect(h.session.request({ intent: 'spindleOffNow' })).toEqual({ allowed: true });
  await h.run(LOST_MS + 1000);
  expect(gcode(h)).toEqual(['M5', 'M9']);
});

/** Spindle off is queued behind a read on the wire. */
function offWaiting(patch: Record<string, string> = {}): Driver {
  const d = connected(patch);
  req(d, { intent: 'read', tokens: ['posx'] });
  d.written();
  expect(req(d, { intent: 'spindleOffNow' })).toEqual({ allowed: true });
  return d;
}

it('a FAULT with Spindle off waiting: M5 and M9 still go out, once', () => {
  const d = offWaiting();
  d.line(UNEXPECTED);
  expect(d.state.overlays).toContain('FAULT');
  if (d.writing === undefined) d.fire('answer');
  d.answer(answers());
  expect(motionLines(d)).toEqual(['M5', 'M9']);
  expect(d.state.overlays).toContain('FAULT');
});

it.each([
  ['a write that failed', (d: Driver) => d.feed({ type: 'writeFailed', epoch: d.state.epoch, at: d.at, detail: 'x' })],
  ['an exception report', (d: Driver) => d.line('{"er":{"fb":450.01,"st":203,"msg":"limit"}}')],
  ['a FAULT while the machine moves', (d: Driver) => { d.line('{"sr":{"vel":100}}'); d.line(UNEXPECTED); }],
] as const)('after %s nothing Run had queued follows', (_, latch) => {
  const d = offWaiting();
  latch(d);
  expect(d.state.overlays).toContain('FAULT');
  expect(d.state.queue).toEqual([]);
  expect(motionLines(d)).toEqual([]);
});

it('a FAULT while a full stop closes: M9 still goes out, and no G90', () => {
  const d = connected();
  closing(d);
  d.written();
  d.line(UNEXPECTED);
  expect(d.state.overlays).toContain('FAULT');
  expect(realtimeNames(d).at(-1)).toBe('feedhold');
  if (d.writing === undefined) d.fire('answer');
  d.answer(answers());
  expect(motionLines(d)).toEqual(['M5', 'M9']);
  expect(d.state.motion).toBeNull();
});

it.each([
  ['a changed footer', '{"r":{},"f":[2,0,10]}', ['M5']],
  ['an answer nobody asked for', UNEXPECTED, ['M5', 'M9']],
] as const)('a FAULT by %s while a full stop of moves Run did not send closes', (_, line, lines) => {
  const d = connected(held);
  closing(d);
  d.written();
  d.line(line);
  expect(d.state.overlays).toEqual(expect.arrayContaining(['FAULT', 'ORPHANED_MOTION']));
  if (d.writing === undefined && d.state.timers.answer !== undefined) d.fire('answer');
  d.answer(answers());
  expect(motionLines(d)).toEqual(lines);
});

it('a poll unanswered while a full stop waits for rest: the stop goes on', () => {
  const d = connected();
  d.intent({ intent: 'stopJob' });
  d.written();
  d.fire('answer');
  expect(d.state.motion).toMatchObject({ reason: 'stopJob', phase: 'hold' });
});

it('a FAULT takes back the direction of a start that was never written', () => {
  const d = connected();
  req(d, { intent: 'read', tokens: ['posx'] });
  d.written();
  expect(req(d, { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 800 })).toEqual({ allowed: true });
  d.line(UNEXPECTED);
  expect(d.state.live.manualDirection).toBeUndefined();
  expect(motionLines(d)).toEqual([]);
});
