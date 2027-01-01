import { expect, it } from 'vitest';
import { answers, connected, phoneBoard, motionLines, realtimeNames } from './motionHarness.ts';

const step = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;
const hold = { ...step, distanceMm: null, owner: 'workspace', holdId: 'h' } as const;
function atX(x: number, unit = 1, tm = 150) {
  const d = connected();
  const read = <T extends number | Record<string, number>>(value: T) => ({ value, at: 0, status: 0 });
  d.state = { ...d.state, live: { ...d.state.live, home: 1, mpoAt: 0, mpo: { x, y: 0, z: 0 } },
    notices: { ...d.state.notices, homedAxes: ['x'] },
    values: { ...d.state.values, unit: read(unit), hom: read({ x: 1 }), sl: read(0), x: { ...read({ tn: 0, tm, am: 1, fr: 1000 }), travelUnit: unit } } };
  return d;
}

it.each([[150, 1, false], [0, -1, false], [151, -1, true], [-2, 1, true], [149, 1, true]] as const)(
  'switch homed, sl off, X %i direction %i', (x, direction, allowed) => {
    const d = atX(x);
    const result = d.intent({ ...step, axes: { x: direction } });
    expect(result.allowed).toBe(allowed);
    if (!allowed) expect(result).toMatchObject({ reason: 'X would go past its travel limit.' });
  });

it('uses the units of the travel read even after the board returns to mm', () => {
  const d = atX(24.4, 0, 1);
  d.state = { ...d.state, values: { ...d.state.values, unit: { value: 1, status: 0, at: 1 } } };
  expect(d.intent(step).allowed).toBe(true);
  expect(atX(24.5, 0, 1).intent(step).allowed).toBe(false);
});

it('leaves a manual position alone', () => {
  const d = atX(150);
  d.state = { ...d.state, notices: { ...d.state.notices, homedAxes: [] } };
  expect(d.intent(step).allowed).toBe(true);
});

it('counts pending Hold pieces once even when polls show an empty planner', () => {
  const d = atX(145.5);
  expect(d.intent(hold).allowed).toBe(true);
  d.answer(answers(), () => realtimeNames(d).includes('feedhold') || motionLines(d).length > 6);
  expect(motionLines(d).filter(line => line.includes('G1 '))).toHaveLength(3);
  expect(realtimeNames(d)).toContain('feedhold');
  expect(d.state.motion?.refusal).toBe('X would go past its travel limit.');
});

it.each([0, 48])('one quiet read without replay, unit status %i', status => {
  const d = atX(149);
  d.state = { ...d.state, live: { ...d.state.live, mpo: {} } };
  expect(d.intent(step)).toMatchObject({ allowed: false, reason: 'Checking X travel…' });
  expect(d.answer(answers({ unit: '{"r":{"unit":1},"f":[3,' + status + ',10]}',
    x: '{"r":{"x":{"am":1,"tn":0,"tm":150}},"f":[3,0,10]}',
    mpo: '{"r":{"mpo":{"x":149,"y":0,"z":0}},"f":[3,0,10]}' }))).toEqual(['unit', 'x', 'mpo']);
  expect(motionLines(d)).toEqual([]);
  // Only a read that failed says so.
  expect(d.state.notices.motion?.text).toBe(status ? 'Run could not check X travel. Try the jog again.' : undefined);
  expect(d.intent(step).allowed).toBe(!status);
});

it('does not jog from an earlier sample after the quiet read omits X', () => {
  const d = atX(0);
  d.state = { ...d.state, live: { ...d.state.live, awaitingAxes: 'retry' } };
  expect(d.intent(step).allowed).toBe(false);
  d.answer(answers({ x: '{"r":{"x":{"am":1,"tn":0,"tm":150}},"f":[3,0,10]}',
    mpo: '{"r":{"mpo":{"y":0,"z":0}},"f":[3,0,10]}' }));
  expect(d.intent(step).allowed).toBe(false);
  expect(motionLines(d)).toEqual([]);
});

it('an unanswered group cannot downgrade a switch-homed jog into an unchecked jog', () => {
  const d = atX(150);
  d.state = { ...d.state, live: { ...d.state.live, mpo: {} } };
  expect(d.intent(step).allowed).toBe(false);
  d.answer(answers({ x: '{"r":{},"f":[3,48,10]}', mpo: '{"r":{"mpo":{"x":150,"y":0,"z":0}},"f":[3,0,10]}' }));
  expect(d.intent(step).allowed).toBe(false);
  expect(motionLines(d)).toEqual([]);
});

it('equal limits disable both sides', () => {
  expect(atX(1, 1, 0).intent(step).allowed).toBe(true);
});

it('a newer individual limit forces one refresh even across repeated presses', () => {
  const d = atX(1);
  d.state = { ...d.state, values: { ...d.state.values, xtm: { value: 5, status: 0, at: 1 } } };
  expect(d.intent(step).allowed).toBe(false);
  expect(d.intent(step).allowed).toBe(false);
  expect(d.writing).toBe('unit');
  expect(d.state.queue.map(q => q.token)).toEqual(['x', 'mpo']);
});

it('a second press during one read does not queue the reads again', () => {
  const d = atX(1);
  d.state = { ...d.state, live: { ...d.state.live, mpo: {} } };
  const refused = { allowed: false, reason: 'Checking X travel…' };
  expect(d.intent(step)).toMatchObject(refused);
  let pressed = false;
  const read = d.answer(answers({ x: '{"r":{"x":{"am":1,"tn":0,"tm":150}},"f":[3,0,10]}',
    mpo: '{"r":{"mpo":{"x":1,"y":0,"z":0}},"f":[3,0,10]}' }), () => {
    if (!pressed && d.writing === 'x') {
      pressed = true;
      expect(d.intent(step)).toMatchObject(refused);
    }
    return false;
  });
  expect(pressed).toBe(true);
  expect(read).toEqual(['unit', 'x', 'mpo']);
  expect(motionLines(d)).toEqual([]);
  expect(d.intent(step).allowed).toBe(true);
});

it('retries an unread range on the next press and retires the failure after success', () => {
  const d = atX(100);
  d.state = { ...d.state, live: { ...d.state.live, missingAxes: ['x'] } };
  const mpo = '{"r":{"mpo":{"x":100,"y":0,"z":0}},"f":[3,0,10]}';
  expect(d.intent(step).allowed).toBe(false);
  d.answer(answers({ x: '{"r":{"x":{"am":1}},"f":[3,0,10]}', mpo }));
  expect(d.state.notices.motion?.text).toContain('could not check');
  expect(d.intent(step).allowed).toBe(false);
  d.answer(answers({ x: '{"r":{"x":{"am":1,"tm":150,"tn":0}},"f":[3,0,10]}', mpo }));
  expect(d.state.notices.motion).toBeUndefined();
  expect(d.intent(step).allowed).toBe(true);
});

it('losing homing evidence while feeding releases the hold', () => {
  const d = atX(40);
  expect(d.intent(hold).allowed).toBe(true);
  d.state = { ...d.state, live: { ...d.state.live, home: 0 } };
  d.answer(answers(), () => realtimeNames(d).includes('feedhold') || motionLines(d).length > 5);
  expect(realtimeNames(d)).toContain('feedhold');
});

function missingSpeed(x: number) {
  const d = atX(x);
  d.state = { ...d.state, values: { ...d.state.values,
    x: { value: { tn: 0, tm: 150, am: 1 }, at: 0, status: 0, travelUnit: 1 } } };
  return d;
}

const slowX = '{"r":{"x":{"am":1,"tn":0,"tm":150,"fr":300}},"f":[3,0,10]}';

it.each([1, -1] as const)('budgets the freshly sized pieces towards the X limit, direction %i', x => {
  const d = missingSpeed(x === 1 ? 147.6 : 2.4);
  expect(d.intent({ ...hold, axes: { x } }).allowed).toBe(true);
  expect(d.state.motion?.jog?.pieceMm).toBe(0);
  d.answer(answers({ x: slowX }), () => realtimeNames(d).includes('feedhold') || motionLines(d).length > 6);
  const moves = motionLines(d).filter(line => line.includes('G91 G1'));
  expect(moves).toEqual(Array(3).fill(`G21 G91 G1 X${x * 0.75} F600`));
  expect(realtimeNames(d)).toContain('feedhold');
  expect(d.state.motion?.refusal).toBe('X would go past its travel limit.');
});

it('a speed answer after the jog ended cannot provide travel limits without the jog units', () => {
  const d = missingSpeed(149);
  expect(d.intent(hold).allowed).toBe(true);
  d.answer(answers(), token => token === 'x');
  expect(d.writing).toBe('x');
  d.written();
  d.state = { ...d.state, base: 'IDLE_HOMED', motion: null, queue: [] };
  d.line(slowX);
  expect(d.state.values.x?.travelUnit).toBeUndefined();
  expect(d.state.values.x?.value).toMatchObject({ tm: 150 });
  const idle = atX(149).state;
  d.state = { ...idle, values: d.state.values };
  expect(d.intent(step)).toMatchObject({ allowed: false, reason: 'Checking X travel…' });
  expect(motionLines(d)).toEqual([]);
});

it('keeps the phone burst inside the travel limit even at startup',()=>{
  const d=phoneBoard(atX(149.5));
  d.intent({...hold,feed:500,owner:{pendantId:'a',n:1,gesture:1},until:250});
  d.answer(answers(),()=>realtimeNames(d).length>0 || motionLines(d).length>3);
  expect(motionLines(d).filter(l=>l.includes('G91'))).toEqual(['G21 G91 G1 X0.4166 F500']);
  expect(d.state.motion?.refusal).toBe('X would go past its travel limit.');
});
