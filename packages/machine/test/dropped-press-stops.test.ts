/** What a stop queued goes out also when a line got no answer or a FAULT latched, and what it says is true. */
import { expect, it } from 'vitest';
import { snapshotOf, type SessionState } from '../src/index.ts';
import { offsAfterFault } from '../src/session/reducers/dropQueue.ts';
import type { FaultCause } from '../src/session/types.ts';
import { jobHarness, runUntil, start, zigzag } from './jobHarness.ts';
import { answers, connected, motionLines, num, realtimeNames, req } from './motionHarness.ts';
import { LOST_MS, boardIn, gcode, loseOne, lostRead } from './droppedPressHarness.ts';
import { EN_READY_BANNER, type Driver } from './sessionDriver.ts';

const remedy = 'The machine did not answer a command. Press Stop job, then acknowledge the fault.';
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

/** Answers every line but `lost`: each of those costs its own timeout, and reads settle it before the next line (late-lines.test.ts). */
function finishWithout(d: Driver, lost: readonly string[]): void {
  for (const _ of lost) {
    d.answer(answers(), () => lost.includes(String(d.state.writing?.line)));
    d.written();
    d.fire('answer');
  }
  d.answer(answers());
}

it.each([
  ['M5', ['M5'], MAY_BE_ON, true],
  ['M9', ['M9'], MAY_BE_ON, true],
  ['every line', ['M5', 'M9', 'G90'], MAY_BE_ON, true],
  ['only G90', ['G90'], remedy, false],
] as const)('a full stop with %s unanswered still writes M5, M9 and G90, ends, and says what is known', (_, lost, text, advise) => {
  const d = connected();
  closing(d);
  finishWithout(d, lost);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.motion).toBeNull();
  expect(d.state.fault?.cause).toBe('stopNotConfirmed');
  expect(d.state).toMatchObject({ queue: [], expected: [] });
  expect(d.state.notices.motion?.text).toBe(text);
  expect(d.state.notices.adviseEstop || !advise).toBe(true);
});

it('a full stop of moves Run did not send, with M5 unanswered: repeat only sends feedhold', () => {
  const d = connected(held);
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  closing(d);
  finishWithout(d, ['M5']);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.notices.motion).toMatchObject({ kind: 'failed', text: MAY_BE_ON, outputsPending: true });
  expect(d.state.fault?.cause).toBe('stopNotConfirmed');
  expect(snapshotOf(d.state, d.config).canStopOrphan).toBe(false);
  const before = realtimeNames(d);
  d.intent({ intent: 'stopJob' });
  expect(realtimeNames(d)).toEqual([...before, 'feedhold']);
  expect(d.state.motion).toBeNull();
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
  expect(h.session.state.job).toMatchObject({ phase: 'stopped', message: remedy });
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

const writeFails = (d: Driver) => d.feed({ type: 'writeFailed', epoch: d.state.epoch, at: d.at, detail: 'x' });
const exception = (d: Driver) => d.line('{"er":{"fb":450.01,"st":20,"msg":"internal"}}');
const footer = (d: Driver) => d.line('{"r":{},"f":[2,0,10]}');

// SAFETY §4.4: Spindle off pressed after one of these faults is M5 then M9 without ORPHANED_MOTION. Pressed just before
// it, it must not do less.
it.each([
  ['a write that failed', writeFails],
  ['an exception report', exception],
  ['a changed footer', footer],
] as const)('Spindle off waiting when %s latches a FAULT: M5 and M9 go out, as for a press after it', (_, latch) => {
  const d = offWaiting();
  latch(d);
  expect(d.state.overlays).toContain('FAULT');
  if (d.writing === undefined && d.state.timers.answer !== undefined) d.fire('answer');
  d.answer(answers());
  expect(motionLines(d)).toEqual(['M5', 'M9']);
});

it.each<[FaultCause, readonly string[], readonly string[]]>([
  ['stopNotConfirmed', ['M5', 'M9'], []],
  ['writeFailed', ['M5', 'M9'], []],
  ['exceptionReport', ['M5', 'M9'], []],
  ['footerRevisionChanged', ['M5', 'M9'], []],
  ['bannerAfterReady', [], []],
  ['unexpectedResponse', ['M5', 'M9'], ['M5', 'M9']],
])('what stays of a waiting Spindle off after %s, without and with ORPHANED_MOTION', (cause, alone, orphaned) => {
  const { state } = offWaiting();
  const lines = (s: SessionState): unknown[] => offsAfterFault(s, cause, false).map((q) => q.line);
  expect(lines(state)).toEqual(alone);
  expect(lines({ ...state, overlays: ['ORPHANED_MOTION'] })).toEqual(orphaned);
  expect(lines({ ...state, base: 'ALARM' })).toEqual([]);
});

it.each([
  ['a restart banner', (d: Driver) => d.line(EN_READY_BANNER)],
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

it('after an orphan stop loses M5 only a new classified connection can flush again', () => {
  const d = connected(held);
  closing(d);
  finishWithout(d, ['M5']);
  const lost = snapshotOf(d.state, d.config);
  const reconnect = 'Check the machine is stopped, then disconnect and connect again.';
  expect(lost.fault?.detail).toBe('The machine did not answer a command. ' + reconnect);
  expect(lost.notices.motion?.text).toBe(MAY_BE_ON);
  expect(d.intent({ intent: 'ackFault' })).toMatchObject({ allowed: false, remedy: reconnect });
  expect(d.intent({ intent: 'disconnect' }).allowed).toBe(true);
  expect(d.state.base).toBe('NOT_CONNECTED');
  d.open();
  d.answer(answers(held));
  expect(d.state.classification?.mode).toBe('full');
  expect(snapshotOf(d.state, d.config).canStopOrphan).toBe(true);
  const from = d.effects.length;
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  d.answer(answers(held), token => token === 'stat' && d.state.motion?.phase === 'flush');
  d.answer(answers());
  expect(realtimeNames(d, from)).toEqual(['feedhold', 'flush']);
  expect(motionLines(d, from)).toEqual(['M5', 'M9', 'G90']);
});

it.each(['M5','M9','G90'])('Stop during a temporary offset ends even without the answer to %s',async line=>{
  const h=await boardIn('');
  const missing=loseOne(h,l=>l===line);
  expect(h.session.request({intent:'tempOffset',axes:['x']}).allowed).toBe(true);
  expect(h.session.state.motion?.op).toBe('change');
  expect(h.session.stopJob().allowed).toBe(true);
  expect(h.session.state.motion?.op).toBe('change');
  await h.run(10000);
  expect(missing.lost).toBe(true);
  expect(gcode(h).slice(-3)).toEqual(['M5','M9','G90']);
  expect(h.session.state.motion).toBeNull();
  if(line!=='G90'){
    expect(h.session.state.notices.motion?.text).toBe(MAY_BE_ON);
    expect(h.session.state.notices.adviseEstop).toBe(true);
  }
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(5000);
  expect(gcode(h).slice(-6)).toEqual(['M5','M9','G90','M5','M9','G90']);
});
