import { expect, it } from 'vitest';
import { answers, connected, motionLines, num, OK, phoneBoard, realtimeNames } from './motionHarness.ts';

const move = { intent: 'jog', axes: { x: 1 }, feed: 500 } as const;
const held = answers({ stat: num('stat', 6), hold: num('hold', 6), qr: num('qr', 31) });

function firstLine(phone = false) {
  const d = phone ? phoneBoard() : connected();
  const owner = { pendantId: 'one', n: 1, gesture: 1 };
  const request = phone ? { ...move, distanceMm: null, owner, until: 250 } : { ...move, distanceMm: 102 };
  expect(d.intent(request).allowed).toBe(true);
  d.answer(answers({ x: '{"r":{"x":{"am":1,"fr":500}},"f":[3,0,10]}' }), () => motionLines(d).some(l => l.includes('G91 G1')));
  expect(d.writing).toBe('gc');
  d.written();
  return d;
}

// Escape is feedhold at the session boundary. Exercise its second route too.
it.each(['Pause', 'Escape', 'Stop job'])('%s repeats ! once on the page step answer', name => {
  const d = firstLine();
  const mark = d.effects.length;
  const intent = name === 'Stop job' ? 'stopJob' : 'feedhold';
  d.intent(intent === 'stopJob' ? { intent: 'stopJob' } : { intent: 'feedhold' });
  if (name === 'Escape') d.intent({ intent: 'feedhold' });
  const before = realtimeNames(d, mark);
  expect(before).toEqual(name === 'Escape' ? ['feedhold', 'feedhold'] : ['feedhold']);
  expect(d.line(OK).filter(e => e.kind === 'writeRealtime')).toMatchObject([{ intent, byte: 33 }]);
  expect(d.writing).toBe('stat');
  if (name === 'Stop job') return;
  d.answer(held);
  expect(d.state.base).toBe('HELD');
  expect(d.intent({ intent: 'resume' }).allowed).toBe(true);
  expect(realtimeNames(d, mark)).toEqual([...before, 'feedhold', 'resume']);
});

it('a delayed answer for a step cannot pause it again after Resume', () => {
  const d = firstLine();
  const owed = d.state.expected;
  d.intent({ intent: 'feedhold' });
  d.line(OK);
  d.answer(held);
  expect(d.intent({ intent: 'resume' }).allowed).toBe(true);
  d.state = { ...d.state, expected: [...owed, ...d.state.expected] };
  const mark = d.effects.length;
  d.line(OK);
  expect(realtimeNames(d, mark)).toEqual([]);
  expect(d.state.motion?.phase).toBe('drain');
});

it('a phone hold never gets the page step retry', () => {
  const d = firstLine(true);
  d.intent({ intent: 'feedhold' });
  const mark = d.effects.length;
  d.line(OK);
  expect(realtimeNames(d, mark)).toEqual([]);
});
