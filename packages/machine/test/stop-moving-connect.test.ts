/**
 * Connect while the board still runs the moves of an earlier page (bench 201, runs 6, 6a and 6b, 2026-12-31). A pushed
 * report with a changing speed stops the questions of the identification. Stop job then sent `!` and no more: the
 * board was never classified, so the full stop never followed and the spindle stayed on. The bytes are from the bench.
 */
import { expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { snapshotOf } from '../src/index.ts';
import { EN_APPROVED, answers, motionLines, num, realtimeNames } from './motionHarness.ts';
import { Driver, EN_READY_BANNER } from './sessionDriver.ts';

const RUNNING = '{"r":{"sr":{"stat":5,"hold":0,"line":82,"vel":229.70,"feed":300.00,"unit":1,"coor":1,"dist":0,"posx":9.605,"posy":7.896,"posz":0.000,"posa":0.000,"mpox":9.605,"mpoy":7.896,"mpoz":0.000,"mpoa":0.000,"spe":1,"spc":1,"sps":1000.000,"cof":0,"com":0,"tool":0}},"f":[3,0,11]}';
const SLOWING = '{"sr":{"vel":55.97,"posx":9.964,"posy":7.900,"mpox":9.964,"mpoy":7.900}}';
const TURNING = '{"sr":{"vel":260.80,"posx":9.441,"posy":7.906,"mpox":9.441,"mpoy":7.906}}';
const CRUISING = '{"sr":{"posx":7.019,"posy":7.930,"mpox":7.019,"mpoy":7.930}}';
const HOLDS = '{"sr":{"stat":6,"hold":6,"vel":0.00,"posx":10.000,"posy":8.100,"mpox":10.000,"mpoy":8.100}}';
const FINISHED = '{"sr":{"stat":3,"hold":0,"vel":0.00}}';
const BOARD = answers({
  sr: RUNNING, fb: num('fb', 450.08), fv: num('fv', 0.97), id: '{"r":{"id":"7X2109-BQQ"},"f":[3,0,11]}',
  fbs: '{"r":{"fbs":null},"f":[3,100,11]}', spph: '{"r":{"spph":null},"f":[3,100,11]}', stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 11),
});
const lines = (d: Driver, from = 0) => d.effects.slice(from).flatMap(e => (e.kind === 'writeLine' ? [e.line.trim()] : []));
const flushing = (d: Driver) => (token: string) => token === 'stat' && d.state.motion?.phase === 'flush';

/** Identified up to `token`; the moving report arrives before its answer. No question goes out after that. */
function interruptedAt(token: string, report = SLOWING, refused?: string, answered = true): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map(b => ({ ...b, fb: 450.08 })) } });
  d.open();
  d.answer(BOARD, asked => asked === token);
  d.written();
  if (refused !== undefined) {
    d.line(refused);
    d.written();
  }
  d.line(report);
  if (!answered) return d;
  d.line(BOARD[token] as string);
  expect(d.writing).toBeUndefined();
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  return d;
}

/** The hold is reported: the rest of the questions, then the full stop, by itself. */
function endsByItself(d: Driver): void {
  d.answer(BOARD, flushing(d));
  expect(d.state.classification).toMatchObject({ dialectId: 'tinyg-en', mode: 'full' });
  expect(snapshotOf(d.state, d.config).canStopOrphan).toBe(true);
  expect(realtimeNames(d)).toContain('flush');
  d.answer(answers());
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.overlays).not.toContain('ORPHANED_MOTION');
  expect(d.state.overlays).not.toContain('FAULT');
  expect(d.state.stopWanted).not.toBe(true);
}

it.each(['fb', 'hv', 'prbp', 'spph'])('the questions stop at %s; one Stop job: `!`, and after the hold the rest of the stop', token => {
  const d = interruptedAt(token);
  d.line(TURNING);
  d.line(CRUISING);
  const from = d.effects.length;
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  expect(realtimeNames(d, from)).toEqual(['feedhold']);
  if (token !== 'spph') {
    d.line(SLOWING);
    expect(lines(d, from)).toEqual([]);
  }
  d.line(HOLDS);
  endsByItself(d);
  expect(lines(d, from).filter(l => l === '{sr:null}')).toEqual([]);
});

/** `!` is all this connection sent as a stop, no more questions go out, and the page can say so. */
function onlyHeld(d: Driver, from: number): void {
  d.line(HOLDS);
  d.line(CRUISING);
  expect(lines(d, from)).toEqual([]);
  expect(new Set(realtimeNames(d))).toEqual(new Set(['feedhold']));
  expect(motionLines(d)).toEqual([]);
  expect(d.state.stopWanted).toBe(false);
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(snapshotOf(d.state, d.config).fullStop).toBe(false);
}

/** Stop job pressed, the hold reported, and the next question on its way. */
function asking(token = 'prbp'): Driver {
  const d = interruptedAt(token);
  d.intent({ intent: 'stopJob' });
  d.line(HOLDS);
  expect(d.writing).toBeDefined();
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  return d;
}

it('only the questions of the identification go out, and no other read is accepted meanwhile', () => {
  const d = asking('fb');
  expect(d.intent({ intent: 'read', tokens: ['x'] }).allowed).toBe(false);
  const from = d.effects.length;
  d.answer(BOARD, token => token === 'spph');
  expect(d.state.classification).toBeNull();
  expect(lines(d, from)).toEqual(['hp', 'id', 'hv', 'fbs', 'spep', 'prbp', 'fstk', 'os', 'spph'].map(token => `{"${token}":null}`));
});

it('an empty answer after the hold does not lead to the {jv:4} write', () => {
  const d = interruptedAt('sr', SLOWING, '{"r":{"sr":null},"f":[3,48,11]}');
  d.intent({ intent: 'stopJob' });
  d.line(FINISHED);
  expect(d.writing).toBe('fb');
  d.written();
  d.line('{"r":{},"f":[3,0,11]}');
  expect(d.state.probe?.normalizing).toBe(false);
  expect(lines(d).filter(l => l.includes('jv'))).toEqual([]);
});

it('a Disconnect meanwhile leaves the unclean mark: ORPHANED_MOTION is still on', () => {
  const d = asking();
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(d.intent({ intent: 'disconnect' }).allowed).toBe(true);
  expect(d.state).toMatchObject({ base: 'NOT_CONNECTED' });
  expect(d.state.stopWanted).not.toBe(true);
});

it('Spindle off does the same', () => {
  const d = interruptedAt('prbp');
  expect(d.intent({ intent: 'spindleOffNow' }).allowed).toBe(true);
  d.line(HOLDS);
  endsByItself(d);
});

it('Pause only holds: no question goes out. Stop job on the held board goes on at once', () => {
  const d = interruptedAt('prbp');
  const from = d.effects.length;
  d.intent({ intent: 'feedhold' });
  d.line(HOLDS);
  expect(lines(d, from)).toEqual([]);
  d.intent({ intent: 'stopJob' });
  endsByItself(d);
});

it('without a press nothing more is asked, also when the old moves end by themselves', () => {
  const d = interruptedAt('prbp');
  const from = d.effects.length;
  for (const report of [TURNING, CRUISING, FINISHED]) d.line(report);
  expect(d.effects.slice(from).filter(e => e.kind === 'writeLine' || e.kind === 'writeRealtime')).toEqual([]);
});

it.each(['before', 'after'])('Stop job pressed %s the speed report stops the questions, with an answer on its way: the next question waits for it', when => {
  const d = interruptedAt('id', CRUISING, undefined, false);
  if (when === 'before') d.intent({ intent: 'stopJob' });
  d.line(SLOWING);
  if (when === 'after') d.intent({ intent: 'stopJob' });
  const from = d.effects.length;
  d.line(HOLDS);
  expect(lines(d, from)).toEqual([]);
  d.line(BOARD['id'] as string);
  expect(d.writing).toBe('hv');
  endsByItself(d);
});

it('the hold is not reported within 3 s: only `!`, also when it is reported later', () => {
  const d = interruptedAt('prbp');
  d.intent({ intent: 'stopJob' });
  expect(d.effects).toContainEqual({ kind: 'armTimer', id: 'settle', seq: d.state.timers.settle, ms: 3000 });
  d.line(TURNING);
  d.fire('settle');
  onlyHeld(d, d.effects.length);
});

/** The board reports motion every 100 ms for `ms`; the time for the hold runs out by the clock, as in the page. */
function movesOn(d: Driver, ms: number): void {
  const armed = () => d.effects.flatMap(e => (e.kind === 'armTimer' && e.id === 'settle' ? [e] : []));
  const start = d.at;
  const last = armed().at(-1);
  let due = last !== undefined && d.state.timers.settle === last.seq ? start + last.ms : Infinity;
  while (d.at < start + ms) {
    const before = armed().length;
    d.at += 100;
    if (d.at >= due) {
      d.fire('settle');
      due = Infinity;
    }
    d.line(d.at % 200 === 0 ? TURNING : SLOWING);
    const again = armed().slice(before).at(-1);
    if (again) due = d.at + again.ms;
  }
}

it.each([
  ['after', 2900, true], ['after', 3100, false], ['after', 10_000, false],
  ['before', 2900, true], ['before', 3100, false], ['before', 10_000, false],
] as const)('Stop job pressed %s the questions stop, and the board moves on for %i ms: the full stop follows: %s', (when, ms, follows) => {
  const d = interruptedAt('id', CRUISING, undefined, false);
  if (when === 'before') d.intent({ intent: 'stopJob' });
  d.line(SLOWING);
  if (when === 'after') d.intent({ intent: 'stopJob' });
  d.line(BOARD['id'] as string);
  movesOn(d, ms);
  if (follows) {
    d.line(HOLDS);
    endsByItself(d);
    return;
  }
  onlyHeld(d, d.effects.length);
  // A new press starts a new window.
  d.line(TURNING);
  d.intent({ intent: 'stopJob' });
  movesOn(d, 2900);
  d.line(HOLDS);
  endsByItself(d);
});

it('the questions end without a board type: no read is open for them any more', () => {
  const d = asking();
  d.answer({ ...BOARD, spph: '{"r":{"spph":null},"f":[3,48,11]}', fstk: '{"r":{"fstk":null},"f":[3,48,11]}' });
  expect(d.state.classification).toMatchObject({ dialectId: null });
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(d.state.probe?.askAfterStop).toBeUndefined();
  expect(realtimeNames(d)).toEqual(['feedhold']);
});

it('those 3 s do not cut off questions that are already under way', () => {
  const d = asking();
  if (d.state.timers.settle !== undefined) d.fire('settle');
  endsByItself(d);
});

it('the board moves again during the questions: only `!`, until Stop job is pressed again', () => {
  const d = asking();
  d.written();
  const from = d.effects.length;
  d.line(TURNING);
  d.line(BOARD['fstk'] as string);
  onlyHeld(d, from);
  d.intent({ intent: 'stopJob' });
  d.line(HOLDS);
  endsByItself(d);
});

it('a question gets no answer: only `!`, also after another press', () => {
  const d = asking('hp');
  d.written();
  d.at += 5000;
  d.fire('answer');
  const from = d.effects.length;
  onlyHeld(d, from);
  d.intent({ intent: 'stopJob' });
  d.line(HOLDS);
  expect(lines(d, from)).toEqual([]);
  expect(realtimeNames(d, from)).toEqual(['feedhold']);
});

it.each([['an unexpected response', '{"r":{},"f":[3,0,6]}'], ['a reset', EN_READY_BANNER]])('%s breaks it off: Stop job pressed in the quiet time does not make that time longer', (_, line) => {
  const d = interruptedAt('prbp');
  d.line(line);
  expect(d.state.probe?.settling).not.toBe('none');
  const quiet = d.state.timers.settle;
  d.intent({ intent: 'stopJob' });
  expect(d.state.timers.settle).toBe(quiet);
  if (line === EN_READY_BANNER) return; // that banner names another build than BOARD
  d.fire('settle');
  d.answer(BOARD, flushing(d));
  expect(realtimeNames(d)).toContain('flush');
});

it('Stop job pressed again during the questions: one more `!`, and the full stop follows once', () => {
  const d = asking();
  const from = d.effects.length;
  d.intent({ intent: 'stopJob' });
  expect(realtimeNames(d, from)).toEqual(['feedhold']);
  endsByItself(d);
  expect(realtimeNames(d).filter(n => n === 'flush')).toHaveLength(1);
});

it('the speed changes while the first question is asked a second time: one Stop job does the same', () => {
  const d = interruptedAt('sr', SLOWING, '{"r":{"sr":null},"f":[3,48,11]}');
  d.intent({ intent: 'stopJob' });
  d.line(HOLDS);
  endsByItself(d);
});

it('a first line answered as G-code still gets only `!`', () => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open();
  d.written();
  d.line('{"r":{},"f":[3,0,11]}');
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  const from = d.effects.length;
  d.line(SLOWING);
  d.intent({ intent: 'stopJob' });
  d.line(HOLDS);
  expect(lines(d, from)).toEqual([]);
  expect(realtimeNames(d, from)).toEqual(['feedhold']);
});

it.each([false, true])('a reset ends the wish: the board is identified again and no stop follows (during the questions: %s)', during => {
  const d = during ? asking() : interruptedAt('prbp');
  if (!during) d.intent({ intent: 'stopJob' });
  d.line(EN_READY_BANNER);
  d.fire('settle');
  d.answer(answers());
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(motionLines(d)).toEqual([]);
});

it('stat 3 before Stop does not classify the board or prove spindle shutdown', () => {
  const d = interruptedAt('fb');
  d.line(FINISHED);
  expect(snapshotOf(d.state, d.config)).toMatchObject({
    base: 'IDENTIFYING', classification: null, canStopOrphan: false,
    probe: { motionReported: true }, live: { stat: 3, vel: 0, spe: 1 },
  });
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  expect(realtimeNames(d)).toEqual(['feedhold']);
  d.line(FINISHED);
  endsByItself(d);
});
