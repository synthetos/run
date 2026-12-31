import { expect, it } from 'vitest';
import { answers, phoneBoard, motionLines, num, realtimeNames } from './motionHarness.ts';

const owner = { pendantId: 'a', n: 1, gesture: 7 };
const press = { intent: 'jog', owner, until: 250, feed: 500, distanceMm: null, axes: { x: 1 } } as const;
const reply = answers({ x: '{"r":{"x":{"am":1,"fr":600}},"f":[3,0,10]}' });

it.each([[true,0,false],[true,1,false],[false,0,false],[false,1,false],[true,0,true],[false,0,true]] as const)(
  'unanswered travel cannot strand the stop, Stop job %s, %i replies, late %s', (stop,replies,late) => {
  const d = phoneBoard();
  d.intent(press);
  d.answer(reply, () => motionLines(d).some(line => line.includes('G91 G1')));
  d.written();
  expect(d.writing).toBe('gc');
  d.written();
  d.at=1;
  d.intent(stop ? {intent:'stopJob'} : {intent:'feedhold',release:true,owner});
  expect(realtimeNames(d)).toEqual(['feedhold']);
  if (replies) d.line(reply.gc!);
  d.at=2000;
  d.fire('answer');
  d.at=2001;
  d.fire('motion');
  const held=answers({stat:num('stat',6),hold:num('hold',6)});
  expect(d.writing).toBe('stat');
  d.answer(held,()=>d.realtime().includes(37));
  expect(realtimeNames(d)).toEqual(['feedhold','feedhold','flush']);
  // An old travel answer ahead of the two fresh polls retires only its
  // own late entry. It cannot advance either the poll or the closing lines.
  if (late) {
    d.line(reply.gc!);
    expect(d.state.expected.filter(e=>e.late)).toHaveLength(1);
    expect(d.writing).toBe('stat');
    expect(motionLines(d)).toHaveLength(3);
  }
  d.at=2002;
  d.answer(answers());
  expect(motionLines(d).slice(3)).toEqual(stop ? ['M5','M9','G90'] : ['G90']);
  expect(d.state.motion).toBeNull();
  expect(d.state.expected).toEqual([]);
  // A lost travel answer is a FAULT (SAFETY §4.4, amended 2026-12-31): no new hold until it is acknowledged.
  expect(d.state.fault?.cause).toBe('stopNotConfirmed');
  expect(d.intent({...press,owner:{...owner,gesture:8},until:2252}).allowed).toBe(false);
  expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(2);
});

it('two rest polls settle both lost pieces but only two more after % settle the stop', () => {
  const d = phoneBoard();
  d.intent(press);
  d.answer(reply, () => motionLines(d).some(line => line.includes('G91 G1')));
  d.written();
  d.written();
  d.at = 1;
  d.intent({ intent: 'stopJob' });
  d.at = 2000;
  d.fire('answer');
  d.at = 2001;
  d.fire('motion');
  expect(d.state.expected.filter(e => e.late && e.phonePieceAt !== undefined)).toHaveLength(2);
  d.answer(answers(), () => realtimeNames(d).includes('flush'));
  expect(d.state.motion?.phase).toBe('flush');
  expect(d.state.expected.some(e => e.token === 'gc')).toBe(false);
  expect(d.state.unflushedLossEpoch).toBe(d.state.epoch);
  d.answer(answers(), () => d.state.motion?.confirmed === 1);
  expect(d.state.unflushedLossEpoch).toBe(d.state.epoch);
  expect(motionLines(d)).not.toContain('M5');
  d.answer(answers(), token => token === 'gc');
  expect(d.state.unflushedLossEpoch).toBeUndefined();
  expect(motionLines(d).at(-1)).toBe('M5');
  expect(d.state.fault?.cause).toBe('stopNotConfirmed');
});
