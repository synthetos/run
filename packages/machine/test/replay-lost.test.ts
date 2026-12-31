import { snapshotOf } from '../src/session/snapshot.ts';
import {w12} from '@synthetos/safety';
import { expect, it } from 'vitest';
import { answers, connected, motionLines, num, OK, realtimeNames } from './motionHarness.ts';

const missing = 'The machine did not answer a command. Press Stop job, then acknowledge the fault.';
const reply = answers({ x: '{"r":{"x":{"am":1,"fr":600}},"f":[3,0,10]}' });
const held = answers({stat:num('stat',6),hold:num('hold',6)});
const step = {intent:'jog',axes:{x:1},feed:500,owner:'workspace',holdId:'a',distanceMm:1} as const;
type D = ReturnType<typeof connected>;

function travel(distanceMm:number|null, d=connected()) {
  expect(d.intent({...step,distanceMm}).allowed).toBe(true);
  const start=d.effects.length;
  d.answer(reply,()=>motionLines(d,start).some(l=>l.includes('G91 G1')));
  expect(d.writing).toBe('gc');
  d.written();
  return d;
}

function timeout(d:D) {
  d.at+=2000;
  d.fire('answer');
  expect(d.state.overlays).toContain('FAULT');
  expect(d.state.notices.motion?.kind).toBe('failed');
}

function barrier(d:D, polls=held) {
  d.answer(polls,()=>realtimeNames(d).includes('flush'));
  expect(realtimeNames(d)).toContain('flush');
  d.answer(answers(),token=>token==='gc');
}

it.each([
  [{hold:6,vel:0},missing],
  [{stat:3,hold:0,vel:0},missing],
  [{hold:4,vel:0},w12()],
  [{hold:6,vel:1},w12()],
  [{hold:6},w12()],
  [{posx:1},w12()],
  [{stat:5,hold:0,vel:0},w12()],
  [{vel:0},w12()],
] as const)('uses only fresh stop evidence at the travel timeout %j', (sr,text)=>{
  const d=travel(1);
  d.intent({intent:'stopJob'});
  d.at=450;
  d.line(JSON.stringify({sr}));
  timeout(d);
  expect(d.state.fault?.detail).toBe(text);
  expect(d.state.notices.motion?.text).toBe(text);
  expect(realtimeNames(d)).not.toContain('flush');
});

it('clears danger only after two complete polls while preserving the fault',()=>{
  const d=travel(1);
  d.intent({intent:'stopJob'});
  d.line('{"sr":{"hold":6,"vel":0}}');
  d.line('{"sr":{"vel":10}}');
  timeout(d);
  expect(d.state.fault?.detail).toBe(w12());
  const start=d.lines().length;
  d.answer(held,()=>d.lines().length>=start+4);
  expect(d.state.fault?.detail).toBe(w12());
  d.answer(held,()=>realtimeNames(d).includes('flush'));
  expect(d.state.fault?.detail).toBe(missing);
  expect(d.state.notices.motion?.text).toBe(missing);
  expect(d.state.overlays).toContain('FAULT');
});

it.each([null,1])('lost travel reply, distance %s',distanceMm=>{
  const d=travel(distanceMm);
  d.at=1;
  d.intent({intent:'stopJob'});
  expect(realtimeNames(d)).toEqual(['feedhold']);
  timeout(d);
  barrier(d);
  d.answer(answers());
  expect(motionLines(d).slice(-3)).toEqual(['M5','M9','G90']);
  expect(d.state.notices.motion?.kind).toBe('failed');
  expect(d.state.expected).toEqual([]);
  const view = snapshotOf(d.state);
  const remedy = 'The machine did not answer a command. Acknowledge the fault.';
  expect(view.fault?.detail).toBe(remedy);
  expect(view.notices.motion?.text).toBe(remedy);
  expect(d.intent(step).allowed).toBe(false);
  expect(d.intent({intent:'ackFault'}).allowed).toBe(true);
});

it('requires a flush even at rest and consumes a late reply before the barrier',()=>{
  const d=travel(1);
  d.intent({intent:'stopJob'});
  timeout(d);
  d.intent({intent:'stopJob'});
  d.answer(answers(),()=>realtimeNames(d).includes('flush'));
  expect(realtimeNames(d)).toContain('flush');
  expect(d.state.expected.some(e=>e.late)).toBe(true);
  d.line(OK);
  expect(d.state.expected.some(e=>e.late)).toBe(false);
  expect(d.writing).toBe('stat');
  const before=d.lines().length;
  d.answer(answers({vel:num('vel',1)}),()=>d.lines().length>=before+8);
  expect(motionLines(d)).not.toContain('M5');
  d.answer(answers());
  expect(motionLines(d).slice(-3)).toEqual(['M5','M9','G90']);
});

it('release restores distance mode without turning off outputs',()=>{
  const d=travel(null);
  d.intent({intent:'feedhold',release:true});
  timeout(d);
  barrier(d);
  d.answer(answers());
  expect(motionLines(d).slice(2)).toEqual(['G90']);
  expect(d.state.motion).toBeNull();
  expect(d.state.notices.motion?.kind).toBe('failed');
});

it('Pause never flushes, a subsequent Stop job does',()=>{
  const d=travel(1);
  d.intent({intent:'feedhold'});
  timeout(d);
  d.answer(held);
  expect(realtimeNames(d)).not.toContain('flush');
  expect(d.state.base).toBe('HELD');
  expect(d.intent({intent:'resume'}).allowed).toBe(false);
  d.intent({intent:'stopJob'});
  barrier(d);
  d.answer(answers());
  expect(motionLines(d).slice(-3)).toEqual(['M5','M9','G90']);
});

it('a missing M5 reply does not strand M9 or G90 or report success',()=>{
  const d=travel(1);
  d.intent({intent:'stopJob'});
  d.line(OK);
  barrier(d);
  expect(motionLines(d).at(-1)).toBe('M5');
  d.written();
  timeout(d);
  expect(motionLines(d).at(-1)).toBe('M9');
  d.written();
  timeout(d);
  expect(motionLines(d).at(-1)).toBe('G90');
  d.written();
  timeout(d);
  expect(d.state.motion).toBeNull();
  expect(d.state.notices.motion?.kind).toBe('failed');
  expect(realtimeNames(d).at(-1)).toBe('flush');
  expect(d.intent({intent:'ackFault'}).allowed).toBe(false);
  const from=d.effects.length;
  d.intent({intent:'stopJob'});
  d.answer(answers());
  expect(realtimeNames(d,from)).toContain('flush');
  expect(motionLines(d,from)).toEqual(['M5','M9','G90']);
  expect(d.state.expected).toEqual([]);
  expect(d.intent({intent:'ackFault'}).allowed).toBe(true);
  d.answer(answers());
  d.at+=250;
  d.fire('verify');
  d.answer(answers());
  expect(d.state.overlays).not.toContain('FAULT');
  expect(d.state.notices.motion).toBeUndefined();
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  expect(d.state.expected).toEqual([]);
  expect(d.intent(step).allowed).toBe(false);
});

it('the first step completes and only the second loses its answer',()=>{
  const d=travel(1);
  d.line(OK);
  d.answer(answers());
  travel(1,d);
  d.intent({intent:'stopJob'});
  timeout(d);
  barrier(d);
  d.answer(answers());
  expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(2);
  expect(motionLines(d).slice(-3)).toEqual(['M5','M9','G90']);
});
it('Go to zero also recovers from a lost rapid answer',()=>{
  const d=connected();
  expect(d.intent({intent:'goToZero',axes:['z'],safeZ:0}).allowed).toBe(true);
  d.answer(answers(),()=>motionLines(d).some(l=>l.includes('G0 Z')));
  expect(d.writing).toBe('gc');
  d.written();
  d.intent({intent:'stopJob'});
  timeout(d);
  barrier(d);
  d.answer(answers());
  expect(motionLines(d).slice(-3)).toEqual(['M5','M9','G90']);
});

it('pressing Stop again while STALE or faulted never cancels cleanup',()=>{
  const d=travel(1);
  d.intent({intent:'stopJob'});
  d.state={...d.state,overlays:['STALE']};
  d.intent({intent:'stopJob'});
  timeout(d);
  barrier(d);
  d.intent({intent:'stopJob'});
  d.answer(answers());
  expect(motionLines(d).slice(-3)).toEqual(['M5','M9','G90']);
  expect(d.state.notices.motion?.kind).toBe('failed');
  d.intent({intent:'stopJob'});
  d.answer(answers());
  expect(motionLines(d).slice(-6)).toEqual(['M5','M9','G90','M5','M9','G90']);
});

it('a lost answer during travel itself initiates a stop without restarting travel',()=>{
  const d=travel(1);
  timeout(d);
  expect(realtimeNames(d)).toContain('feedhold');
  barrier(d);
  d.answer(answers());
  expect(motionLines(d).slice(2)).toEqual(['G90']);
});
it('never flushes a silent board and still allows Disconnect',()=>{
  const d=travel(1);
  d.intent({intent:'stopJob'});
  timeout(d);
  d.written();
  d.at=3001;
  d.fire('motion');
  expect(d.state.overlays).toContain('FAULT');
  expect(realtimeNames(d)).not.toContain('flush');
  expect(d.state.fault?.detail).toBe(w12());
  expect(d.intent({intent:'disconnect'}).allowed).toBe(true);
});

it('a lost work-zero reply stays on its own change path',()=>{
  const d=connected();
  expect(d.intent({intent:'setWorkZero',axes:['x']}).allowed).toBe(true);
  d.answer(answers(),t=>t==='gc');
  d.written();
  d.at=2000;
  d.fire('answer');
  expect(d.state.overlays).toContain('STALE');
  expect(realtimeNames(d)).toEqual([]);
});
