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
function interruptedAt(token: string, report = SLOWING, refused?: string): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map(b => ({ ...b, fb: 450.08 })) } });
  d.open();
  d.answer(BOARD, asked => asked === token);
  d.written();
  if (refused !== undefined) {
    d.line(refused);
    d.written();
  }
  d.line(report);
  d.line(BOARD[token] as string);
  expect(d.writing).toBeUndefined();
  expect(d.state.overlays).toContain('ORPHANED_MOTION');
  return d;
}

/** The hold is reported: the rest of the questions, then the full stop, by itself. */
function endsByItself(d: Driver): void {
  d.answer(BOARD, flushing(d));
  expect(d.state.classification).toMatchObject({ dialectId: 'tinyg-en', mode: 'full' });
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

it('a Disconnect while the rest is read is not clean', () => {
  const d = interruptedAt('prbp');
  d.intent({ intent: 'stopJob' });
  d.line(HOLDS);
  expect(d.state.overlays).not.toContain('ORPHANED_MOTION');
  expect(snapshotOf(d.state).motionUnjudged).toBe(true);
  endsByItself(d);
  expect(snapshotOf(d.state).motionUnjudged).toBeUndefined();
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

it('the hold is reported while the answer is still on its way: the next question waits for that answer', () => {
  const d = interruptedAt('id');
  d.intent({ intent: 'stopJob' });
  d.line(HOLDS);
  expect(d.writing).toBe('hv');
  d.written();
  const from = d.effects.length;
  d.line(TURNING);
  d.line(HOLDS);
  expect(lines(d, from)).toEqual([]);
  d.line(BOARD['hv'] as string);
  endsByItself(d);
});

it.each([[3000, 1], [3001, 0]])('at rest %i ms after the press: %i question goes out', (ms, asked) => {
  const d = interruptedAt('prbp');
  d.intent({ intent: 'stopJob' });
  const from = d.effects.length;
  d.at += ms;
  d.line(HOLDS);
  expect(lines(d, from)).toHaveLength(asked);
  expect(d.state.overlays.includes('ORPHANED_MOTION')).toBe(asked === 0);
});

it('a board that did not answer gets no more questions, only `!`', () => {
  const d = interruptedAt('hp');
  d.intent({ intent: 'stopJob' });
  d.line(HOLDS);
  d.written();
  d.at += 5000;
  d.fire('answer');
  const from = d.effects.length;
  d.line(HOLDS);
  d.intent({ intent: 'stopJob' });
  expect(lines(d, from)).toEqual([]);
  expect(realtimeNames(d, from)).toEqual(['feedhold']);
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

it('a reset ends the wish: the board is identified again and no stop follows', () => {
  const d = interruptedAt('prbp');
  d.intent({ intent: 'stopJob' });
  d.line(EN_READY_BANNER);
  d.fire('settle');
  d.answer(answers());
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(motionLines(d)).toEqual([]);
});
