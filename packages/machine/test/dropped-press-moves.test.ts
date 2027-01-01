/** A dropped line ends the press it belongs to: jogs, Home, typed moves, and the closing line of a move. */
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { runUntil } from './jobHarness.ts';
import { answers, connected, motionLines, req } from './motionHarness.ts';
import { boardIn, expectIdle, gcode, loseOne, lostRead } from './droppedPressHarness.ts';
import type { Harness } from './sessionHarness.ts';

const NOT_SENT = 'Not sent: the board did not answer the check reads in time.';
const STOPPED = 'Stopped before the move finished.';
const SWITCHES = { __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60 };
const step = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;
const hold = { ...step, distanceMm: null, owner: 'workspace', holdId: 'h' } as const;
const typed = { intent: 'typedMove', line: 'G1 X40 F600' } as const;
const PRESSES: [string, SessionIntent, 'motion' | 'change' | 'typed'][] = [
  ['a jog step', step, 'motion'],
  ['a held jog', hold, 'motion'],
  ['Home', { intent: 'home', axes: ['x', 'y', 'z'] }, 'change'],
  ['a typed move', typed, 'typed'],
];
const jogLines = (h: Harness) => gcode(h).filter((w) => w.includes('G91 G1'));

/** Ten seconds with the button down: the page renews a held jog. Without one, the renewal is refused. */
async function runHeld(h: Harness): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await h.run(100);
    h.session.request({ intent: 'jog', renew: true, owner: hold.owner, holdId: hold.holdId });
  }
}

it.each(PRESSES)('%s with the read before it lost: no line of it is written, and the next press works', async (_, press, notice) => {
  const h = await boardIn('', SWITCHES);
  h.session.read(['x', 'y', 'z']);
  await h.run(1000);
  await lostRead(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  await runHeld(h);
  expect(gcode(h)).toEqual([]);
  expect(h.session.state.notices[notice]).toMatchObject({ kind: 'refused', text: notice === 'change' ? 'Not sent: the board did not answer in time.' : NOT_SENT });
  expectIdle(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  expect(await runUntil(h, () => gcode(h).length > 0)).toBe(true);
});

it.each([['step', step], ['held', hold]] as const)('a %s jog whose own G21 gets no answer: no piece follows it, and it ends in G90', async (_, press) => {
  const h = await boardIn('G20');
  loseOne(h, (line) => line === 'G21');
  expect(h.session.request(press)).toEqual({ allowed: true });
  await runHeld(h);
  expect(jogLines(h)).toEqual([]);
  expect(gcode(h)).toEqual(['G21', 'G90 G20']);
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'refused', text: STOPPED });
  expectIdle(h);
});

it('a typed move with a later piece dropped: it is held, no piece follows, and it is not called done', async () => {
  const h = await boardIn('');
  expect(h.session.request(typed)).toEqual({ allowed: true });
  let waiting = false;
  loseOne(h, (line) => {
    waiting = /^\{"(hold|vel|qr)"/.test(line) && h.session.state.queue.some((q) => q.purpose === 'motion');
    return waiting;
  });
  expect(await runUntil(h, () => waiting, 10_000, 1), 'a piece waited behind a read').toBe(true);
  const sent = gcode(h).length;
  await h.run(15_000);
  expect(gcode(h).length).toBe(sent);
  expect(h.session.state.notices.typed).toMatchObject({ kind: 'refused', text: STOPPED });
  expectIdle(h);
});

it('a read lost while a move runs, with no line of it waiting, ends nothing', async () => {
  const h = await boardIn('');
  expect(h.session.request({ ...step, distanceMm: 60 })).toEqual({ allowed: true });
  expect(await runUntil(h, () => jogLines(h).length === 1)).toBe(true);
  loseOne(h, (line) => line === '{"qr":null}');
  await h.run(20_000);
  expect(gcode(h)).toEqual(['G21', expect.stringContaining('G91 G1 X60'), 'G90']);
  expect(h.session.state.notices.motion).toBeUndefined();
  expect(h.device.snapshot().position[0]).toBeCloseTo(60, 2);
  expectIdle(h);
});

/** A go to zero whose moves are over: its closing line is the next one. */
function closing() {
  const d = connected();
  req(d, { intent: 'goToZero', axes: ['z'], safeZ: 5 });
  d.answer(answers(), () => d.state.motion?.phase === 'drain' && d.state.motion.steps.length === 0 && d.state.motion.confirmed === 1 && d.writing === 'qr');
  return d;
}

it('the closing line itself gets no answer: the move ends, and the line is not written twice', () => {
  const d = closing();
  d.answer(answers(), () => d.state.motion?.phase === 'finish');
  expect(motionLines(d).at(-1)).toBe('G90');
  const written = motionLines(d).length;
  d.written();
  d.fire('answer');
  expect(d.state.motion).toBeNull();
  d.answer(answers());
  expect(motionLines(d).length).toBe(written);
});

it('the closing line waits behind a lost read: it goes out once the board answers at rest', () => {
  const d = closing();
  req(d, { intent: 'read', tokens: ['posx'] });
  d.answer(answers(), () => d.state.motion?.phase === 'finish' && d.writing === 'posx');
  const written = motionLines(d).length;
  d.written();
  d.fire('answer');
  expect(d.state.motion?.phase).toBe('flush');
  d.fire('motion');
  d.answer(answers());
  expect(motionLines(d).slice(written)).toEqual(['G90']);
  expect(d.state.motion).toBeNull();
});
