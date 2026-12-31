/** What a press sets in advance is taken back when its line is dropped before it was written, and the next one works. */
import { expect, it } from 'vitest';
import { PHASE_2_RELEASE, withFlasher, withSettingsWrites } from '@synthetos/safety';
import { feedLimitWindow } from '../src/session/feedLimit.ts';
import { onJobDropped } from '../src/session/job/dropped.ts';
import { jobHarness, load, runUntil, start } from './jobHarness.ts';
import { TC, ready, tx, withJob } from './jobLayerHarness.ts';
import { answers, connected, motionLines, num, OK, req } from './motionHarness.ts';
import { LOST_MS, boardIn, expectIdle, gcode, loseOne, lostRead } from './droppedPressHarness.ts';
import type { Driver } from './sessionDriver.ts';

const NOT_SENT = 'Not sent: the board did not answer in time.';
const cw = { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 800 } as const;
const ccw = { ...cw, direction: 'ccw' } as const;

it.each([
  ['spindle on', cw, 'M3 S800'],
  ['mist on', { intent: 'spindleOn', output: 'mist' }, 'M7'],
  ['flood on', { intent: 'spindleOn', output: 'flood' }, 'M8'],
] as const)('%s with the read before it lost: said as not sent, and nothing is held against the next press', async (_, press, line) => {
  const h = await boardIn('');
  await lostRead(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  await h.run(LOST_MS);
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'refused', text: NOT_SENT });
  expect(h.session.state.live.manualDirection).toBeUndefined();
  await h.run(10_000);
  expect(gcode(h)).toEqual([]);
  expectIdle(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  expect(h.session.request({ intent: 'spindleOffNow' })).toEqual({ allowed: true });
  await h.run(1000);
  expect(gcode(h)[0]).toBe(line);
});

it('the other direction starts after a dropped start, but not after one that was written', async () => {
  const h = await boardIn('');
  await lostRead(h);
  h.session.request(cw);
  await h.run(LOST_MS + 1000); // and heard from again
  expect(h.session.request(ccw)).toEqual({ allowed: true });
  await h.run(1000);
  expect(gcode(h)).toEqual(['M4 S800']);
  // The spindle turns left now: a second, faster start is dropped, and the direction stays reserved.
  await lostRead(h, 'x');
  expect(h.session.request({ ...ccw, rpm: 900 })).toEqual({ allowed: true });
  await h.run(LOST_MS + 1000);
  expect(gcode(h)).toEqual(['M4 S800']);
  expect(h.session.state.live.manualDirection).toBe('ccw');
  expect(h.session.request(cw)).toMatchObject({ allowed: false, reason: 'Turn the spindle off first.' });
});

it('Load file with the read before it lost: said, not left loading, and the file loads again', async () => {
  const h = await jobHarness();
  await lostRead(h);
  expect(h.session.loadJob({ name: 'part.nc', text: 'G21 G90\nG1 X1 F600\nM30' })).toEqual({ allowed: true });
  await h.run(LOST_MS + 1000);
  expect(h.session.snapshot.job).toMatchObject({ phase: 'blocked', message: 'The file could not be checked: the board did not answer the sys read in time.' });
  await load(h, 'G21 G90\nG1 X1 F600\nM30');
  expect(h.session.snapshot.job?.phase).toBe('ready');
});

it('the modes line before Start dropped: the job did not start, and nothing of it is written', async () => {
  const h = await boardIn('G91');
  await start(h, 'G1 X1 F600\nG1 X2\nM30');
  // A read by hand goes out ahead of the modes line, and is lost.
  loseOne(h, (line) => line === '{"sys":null}');
  h.session.read(['sys']);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'failed', 5000)).toBe(true);
  expect(h.session.snapshot.job?.message).toBe('The job did not start: the file could not be checked again (the board did not answer the sys read in time).');
  await h.run(10_000);
  expect(gcode(h)).toEqual([]);
  expectIdle(h);
});

it('the reads before a tool change M5 lost: M5 and M9 still go out, and the card says so', async () => {
  const h = await jobHarness();
  await start(h, TC);
  expect(await runUntil(h, () => h.session.state.job?.phase === 'outputsOff', 30_000, 1)).toBe(true);
  loseOne(h, (line) => line === '{"dist":null}');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange', 10_000)).toBe(true);
  expect(gcode(h)).toEqual(expect.arrayContaining(['M5', 'M9']));
  expect(h.device.snapshot().spindle).toBe('off');
});

/** Runs `press` behind a read that gets no answer. */
function behindLost(d: Driver, press: () => void): void {
  req(d, { intent: 'read', tokens: ['posx'] });
  d.written();
  press();
  d.fire('answer');
}

it('a settings write dropped at its first read: "not written", and the next write works', () => {
  const d = connected({}, { release: withSettingsWrites(PHASE_2_RELEASE, 'staging') });
  behindLost(d, () => expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 })).toEqual({ allowed: true }));
  expect(d.state.settingWrite).toMatchObject({ phase: 'done', outcome: 'refused', detail: 'Not written: the board did not answer the posx read in time.' });
  d.answer(answers());
  d.line('{"sr":{"stat":1}}'); // heard from again
  expect(d.lines().some((l) => l.includes('1234'))).toBe(false);
  expect(d.intent({ intent: 'settingsWrite', key: 'xvm', value: 1234 })).toEqual({ allowed: true });
});

it('a read-back after a zero dropped behind another line: the zero is not verified, not left pending', () => {
  const d = connected();
  req(d, { intent: 'setWorkZero', axes: ['x'] });
  for (let i = 0; i < 20 && d.state.motion !== null; i++) {
    d.answer(answers(), () => d.state.motion === null);
    if (d.state.motion !== null && d.writing === undefined) d.fire('motion');
  }
  expect(d.state.notices.change?.kind).toBe('pending');
  d.written();
  d.fire('answer');
  expect(d.state.notices.change).toMatchObject({ kind: 'failed', unverified: true, text: 'Position not verified.' });
});

it('a zero whose read-back waits behind a lost read: not verified, not left pending', () => {
  const d = connected();
  req(d, { intent: 'setWorkZero', axes: ['x'] });
  d.answer(answers(), (token) => token !== 'gc');
  req(d, { intent: 'read', tokens: ['posx'] });
  for (let i = 0; i < 20 && d.state.notices.change?.kind !== 'pending'; i++) {
    d.answer(answers(), () => d.state.notices.change?.kind === 'pending');
    if (d.writing === undefined) d.fire('motion');
  }
  req(d, { intent: 'read', tokens: ['posx'] });
  // The hand read is on the wire and the whole read-back waits: the order the queue can have after a second press.
  const own = d.state.queue.filter((q) => q.receipt !== undefined);
  expect(own.length).toBeGreaterThan(0);
  const { receipt: _own, ...byHand } = d.state.writing!;
  d.state = { ...d.state, writing: byHand };
  d.written();
  d.fire('answer');
  expect(d.state.notices.change).toMatchObject({ kind: 'failed', unverified: true, text: 'Position not verified.' });
});

it('a bootloader entry dropped at its first read: refused with the reason', () => {
  const d = connected({}, { release: withFlasher(withSettingsWrites(PHASE_2_RELEASE, 'staging'), 'staging') });
  behindLost(d, () => expect(d.intent({ intent: 'flash' })).toEqual({ allowed: true }));
  expect(d.state.bootEntry).toBeNull();
  expect(d.state.notices.bootRefused).toBe('the board did not answer the posx read in time');
});

it('Start with its line mode, modes line or feed-limit line dropped is not left waiting', async () => {
  const missed = { token: 'sys', purpose: 'request' } as const;
  const s = await ready();
  const line = tx(withJob({ ...s, rxm: { ...s.rxm, step: { kind: 'write', purpose: 'job', value: 1 } } }, { phase: 'preparing' }));
  onJobDropped(line.t, [{ token: 'rxm', purpose: 'lineMode', value: 1 }], missed, 5);
  expect(line.t.s.rxm.step).toBeNull();
  expect(line.t.s.job).toMatchObject({ phase: 'failed', message: 'The job did not start: line mode could not be confirmed (the board did not answer the sys read in time).' });
  const modes = tx(withJob(s, { phase: 'checking' }));
  onJobDropped(modes.t, [{ token: 'gc', purpose: 'motion', line: 'G90', intent: 'jobModes' }], missed, 5);
  expect(modes.t.s.job?.phase).toBe('failed');
  const limit = tx(withJob(s, { phase: 'running', feedLimit: feedLimitWindow(10) }));
  onJobDropped(limit.t, [{ token: 'rt', purpose: 'jobRuntime', line: '{"rt":{"fi":10}}' }], missed, 5);
  expect(limit.t.s.job).toMatchObject({ phase: 'running', feedLimit: null });
});

const CLEAR = { ...answers(), stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) };

// Which of the two was lost is not told apart (interrupted-alarm.test.ts): the way out is the reset the page names.
it('Clear alarm dropped after a Home that alarmed: said, and it counts as failed', () => {
  const d = homeAlarmed();
  behindLost(d, () => expect(d.intent({ intent: 'clearAlarm' })).toEqual({ allowed: true }));
  expect(motionLines(d)).not.toContain('{"clear":null}');
  expect(d.state.live.homeAlarm).toBe('failed');
  expect(d.state.notices.motion).toMatchObject({ kind: 'refused', text: NOT_SENT });
  d.line('{"sr":{"stat":2,"vel":0}}');
  expect(d.intent({ intent: 'clearAlarm' }).allowed).toBe(false);
});

it('Clear alarm held back as it was to be written: it was not sent, and can be pressed again', () => {
  const d = homeAlarmed();
  expect(d.intent({ intent: 'clearAlarm' })).toEqual({ allowed: true });
  d.answer(CLEAR, (token) => token === 'clear');
  d.feed({ type: 'lineDropped', epoch: d.state.epoch, seq: d.state.writing!.seq, at: d.at });
  expect(d.state.live.homeAlarm).toBe('clearable');
  d.line('{"sr":{"stat":2,"vel":0}}');
  expect(d.intent({ intent: 'clearAlarm' })).toEqual({ allowed: true });
});

/** A Home that ended in an alarm which Clear alarm may clear. */
function homeAlarmed(): Driver {
  const d = connected();
  d.intent({ intent: 'read', tokens: ['x'] });
  d.answer(answers({ x: '{"r":{"x":{"am":1,"sn":0,"sx":1,"sv":500,"tn":0,"tm":100,"lb":2}},"f":[3,0,10]}' }));
  expect(d.intent({ intent: 'home', axes: ['x'] })).toEqual({ allowed: true });
  d.written();
  d.line(OK);
  d.answer(CLEAR);
  d.line('{"sr":{"stat":2,"vel":0,"mpox":100}}');
  return d;
}

it('Home whose last read-back gets no answer: not verified and not homed, never left homing', () => {
  const d = connected();
  d.intent({ intent: 'read', tokens: ['x'] });
  d.answer(answers({ x: '{"r":{"x":{"am":1,"sn":0,"sx":1,"sv":500,"tn":0,"tm":100,"lb":2}},"f":[3,0,10]}' }));
  expect(d.intent({ intent: 'home', axes: ['x'] })).toEqual({ allowed: true });
  for (let i = 0; i < 20 && d.state.motion?.phase !== 'readback'; i++) {
    d.answer(answers(), () => d.state.motion?.phase === 'readback');
    if (d.writing === undefined) d.fire('motion');
  }
  d.written();
  d.fire('answer');
  expect(d.state.motion).toBeNull();
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  expect(d.state.notices.change).toMatchObject({ kind: 'failed', text: 'Position not verified.' });
  expect(d.state.notices.homedAxes).toEqual([]);
});
