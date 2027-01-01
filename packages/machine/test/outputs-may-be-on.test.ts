/** While the board owes an M5 or M9 of Run's, the snapshot carries the sentence that says so (W-2, MW-1, MW-2). */
import { expect, it } from 'vitest';
import { snapshotOf, type SessionState } from '../src/index.ts';
import { noteOffAnswer, noteOffMissed, noteOffTaken, OUTPUTS_MAY_BE_ON, oweOff } from '../src/session/outputsDropped.ts';
import type { PendingRead } from '../src/session/types.ts';
import { answers, connected } from './motionHarness.ts';

const recorder = () => ({ s: connected().state, set(patch: Partial<SessionState>) { this.s = { ...this.s, ...patch }; } });
const line = (text: string, intent: string): PendingRead => ({ token: 'gc', purpose: 'motion', line: text, intent }) as PendingRead;
const words = (t: { s: SessionState }) => snapshotOf(t.s).outputsMayBeOn;

it('each of the two is owed on its own, until the board takes that one', () => {
  const t = recorder();
  expect(words(t)).toBeUndefined();
  noteOffMissed(t, [line('M9', 'stopJob')]);
  noteOffAnswer(t, line('M5', 'stopJob'), 0);
  expect(words(t)).toBe(OUTPUTS_MAY_BE_ON);
  noteOffAnswer(t, line('M5', 'spindleOffNow'), 100);
  noteOffAnswer(t, line('M9', 'spindleOffNow'), 0);
  expect(t.s.offOwed).toEqual(['M5']);
  noteOffTaken(t, ['M5', 'M9']);
  expect(words(t)).toBeUndefined();
});

it('only an M5 or M9 that Run wrote to turn them off can be owed', () => {
  const t = recorder();
  noteOffMissed(t, [line('G90', 'stopJob'), line('M5', 'typed'), { token: 'sr', purpose: 'poll' } as PendingRead]);
  noteOffAnswer(t, line('G90', 'stopJob'), 100);
  noteOffTaken(t, ['M5']);
  expect(t.s.offOwed).toBeUndefined();
});

const UNEXPECTED = '{"r":{"bogus":1},"f":[3,0,10]}';

it('a fault before the stop has sent them: both are owed', () => {
  const d = connected();
  expect(d.intent({ intent: 'stopJob' }).allowed).toBe(true);
  d.line(UNEXPECTED);
  expect(d.state.overlays).toContain('FAULT');
  expect(d.state.offOwed).toEqual(['M5', 'M9']);
});

it('a fault while the stop closes: only what the board has not taken yet', () => {
  const d = connected();
  d.intent({ intent: 'stopJob' });
  for (let i = 0; i < 40 && d.state.writing?.line !== 'M9'; i++) {
    d.answer(answers(), () => d.state.writing?.line === 'M9');
    if (d.writing === undefined) d.fire('motion');
  }
  expect(d.state.writing?.line).toBe('M9');
  d.line(UNEXPECTED);
  expect(d.state.offOwed).toEqual(['M9']);
});

it('no message speaks for it: another one in its place changes nothing', () => {
  const t = recorder();
  oweOff(t);
  t.set({ notices: { ...t.s.notices, motion: { kind: 'failed', text: 'The machine did not answer a command.', at: 1 } } });
  expect(words(t)).toBe(OUTPUTS_MAY_BE_ON);
  t.set({ offOwed: [], notices: { ...t.s.notices, motion: { kind: 'failed', text: OUTPUTS_MAY_BE_ON, at: 1 } } });
  expect(words(t)).toBeUndefined();
});
