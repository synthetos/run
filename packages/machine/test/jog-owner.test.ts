import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { answers, connected, modes, motionLines, realtimeNames, OK } from './motionHarness.ts';

const hold = { owner: 'workspace', holdId: 'press-1' } as const;
const start = { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 600, ...hold } as const;

it('only the accepted hold owner and press can renew, without changing release', () => {
  const d = connected();
  expect(d.intent(start).allowed).toBe(true);
  d.at = 100;
  for (const identity of [{}, { ...hold, owner: 'other' }, { ...hold, holdId: 'older' }]) {
    expect(d.intent({ intent: 'jog', renew: true, ...identity } as SessionIntent).allowed).toBe(false);
    expect(d.state.motion?.jog?.renewedAt).toBe(0);
  }
  expect(d.intent({ intent: 'jog', renew: true, ...hold }).allowed).toBe(true);
  expect(d.state.motion?.jog?.renewedAt).toBe(100);
  expect(d.intent({ intent: 'feedhold', release: true }).allowed).toBe(true);
  expect(realtimeNames(d)).toContain('feedhold');
});

it('refuses an unbound hold before any line is sent', () => {
  const d = connected();
  const count = d.effects.length;
  for (const identity of [{ owner: '' }, { holdId: '' }]) {
    expect(d.intent({ ...start, ...identity }).allowed).toBe(false);
  }
  expect(d.effects.slice(count).some(e => e.kind === 'writeLine')).toBe(false);
});

it.each(['renew', 'answer', 'poll'])('a late %s cannot feed a hold past the deadline before the timer runs', source => {
  const d = connected();
  // X's rate is known, so its first piece is the next line (motion/jogSpeed.ts).
  d.state = { ...d.state, values: { ...d.state.values, x: { value: { am: 1, fr: 1000 }, at: 0, status: 0, travelUnit: 1 } } };
  expect(d.intent(start).allowed).toBe(true);
  modes(d);
  if (source === 'poll') d.answer(answers(), token => token === 'qr');
  const mark = d.effects.length;
  d.at = 500;
  if (source === 'renew') expect(d.intent({ intent: 'jog', renew: true, ...hold }).allowed).toBe(false);
  if (source === 'answer') {
    d.written();
    d.line(OK);
  }
  if (source === 'poll') {
    expect(d.writing).toBe('qr');
    d.written();
    d.line(answers()['qr']!);
  }
  expect(realtimeNames(d, mark)).toEqual(['feedhold']);
  expect(motionLines(d, mark)).toEqual([]);
  expect(d.state.motion?.reason).toBe('keepalive');
});
