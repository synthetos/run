import { checkQueuedLine } from '../src/session/missingSwitch.ts';
import { workspaceRuntime } from '../src/session/workspaceRuntime.ts';
import {phonePiece, smoothStart} from '../src/session/motion/phoneQueue.ts';
import {expect,it} from 'vitest';
import {answers,phoneBoard,motionLines,num,OK,realtimeNames} from './motionHarness.ts';

const owner={pendantId:'a',n:1,gesture:7};
const press={intent:'jog',owner,until:250,feed:500,distanceMm:null,axes:{x:1}} as const;
const reply=answers({x:'{"r":{"x":{"am":1,"fr":600}},"f":[3,0,10]}'});
function first(complete=true){
  const d=phoneBoard();
  expect(d.intent(press).allowed).toBe(true);
  d.answer(reply,()=>motionLines(d).some(line=>line.includes('G91 G1')));
  expect(d.writing).toBe('gc');
  if(complete) d.written();
  return d;
}

it.each([501,600,1000,499.5])('refuses a phone speed of %i before writing',feed=>{
  const d=phoneBoard();
  expect(d.intent({...press,feed}).allowed).toBe(false);
  expect(motionLines(d)).toEqual([]);
});

it.each([{intent:'feedhold',release:true,owner},{intent:'feedhold'},{intent:'stopJob'}] as const)(
  'repeats ! on the first answer after %j, never sending piece two',stop=>{
    const d=first(false);
    expect(d.state.queue[0]?.token).toBe('gc');
    d.intent(stop);
    d.written();
    expect(realtimeNames(d)).toEqual(['feedhold']);
    d.line(OK);
    expect(realtimeNames(d)).toEqual(['feedhold','feedhold']);
    expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(1);
  });

function firstFive(){
  const d=first();
  d.line(OK);
  for(let i=1;i<5;i++){
    expect(d.writing).toBe('gc');
    d.written();
    d.line(OK);
  }
  expect(d.writing).toBe('qr');
  return d;
}

it('charges every write, keeps five at most and only credits completed travel on a report',()=>{
  const d=firstFive();
  for(const qr of [27,27,28]){
    expect(d.writing).toBe('qr');
    d.written();
    d.line(num('qr',qr));
    if(qr!==27){
      expect(d.writing).toBe('gc');
      d.written();
      d.line(OK);
    }
    expect(d.state.motion?.queued).toBe(0);
  }
  expect(motionLines(d).filter(l=>l.includes('G91'))).toEqual(Array(6).fill('G21 G91 G1 X0.4166 F500'));
});

it.each([26,-1,30.5,33])('ends on inconsistent qr %i',qr=>{
  const d=firstFive();
  d.written();
  d.line(num('qr',qr));
  expect(realtimeNames(d)).toContain('feedhold');
});

it('a late capacity answer cannot extend travel with timers frozen',()=>{
  const d=firstFive();
  d.written();
  d.at=151;
  d.line(num('qr',28));
  expect(realtimeNames(d)).toContain('feedhold');
  expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(5);
});
it.each([{z:1},{z:1,x:1}] as const)('accepts Z alone and rejects a mixed Z gesture %j',axes=>{
  expect(phoneBoard().intent({...press,axes}).allowed).toBe(!('x' in axes));
});

it.each([{hold:num('hold',6)},{qr:num('qr',31)},{x:'{"r":{"x":{"am":1}},"f":[3,0,10]}'}])(
  'requires a rest poll and axis rate %j',patch=>{
    const d=phoneBoard();
    d.intent(press);
    d.answer({...reply,...patch},()=>realtimeNames(d).length>0);
    expect(realtimeNames(d)).toContain('feedhold');
    expect(motionLines(d).join(' ')).not.toContain('G91');
  });

it('expires at an answer without writing a successor',()=>{
  const d=first(false);
  d.at=250;
  d.line(OK);
  expect(realtimeNames(d)).toContain('feedhold');
  expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(1);
});

it('does not top up with an unknown state even when capacity returns',()=>{
  const d=firstFive();
  d.state={...d.state,live:{...d.state.live,stat:999}};
  d.written();
  d.line(num('qr',32));
  expect(realtimeNames(d)).toContain('feedhold');
});
it('keeps every allowed feed inside both distance bounds, including diagonals',()=>{
  for(const dimensions of [1,2]) for(let feed=1;feed<=500;feed++){
    const length=phonePiece(feed,100,dimensions)*Math.sqrt(dimensions);
    expect(length).toBeGreaterThan(0);
    expect(length).toBeLessThanOrEqual(feed*50/60000+1e-12);
    expect(length*5).toBeLessThanOrEqual(feed*250/60000+1e-12);
  }
});

it.each([151,201])('points to the computer before travel after %i ms of polling',at=>{
  const d=phoneBoard();
  d.intent(press);
  d.answer(reply,t=>t==='stat');
  d.at=at;
  d.answer(reply,()=>realtimeNames(d).length>0);
  expect(d.state.motion?.refusal).toBe('Finish this on the computer.');
  expect(motionLines(d).join(' ')).not.toContain('G91');
});
it('reports a late answer during motion as LinkSlow',()=>{
  const d=first();
  d.at=151;
  d.line(OK);
  expect(d.state.motion?.refusal).toBe('Link slow. Lift and press again.');
});

it('bounds a phone piece at 50 ms even at half feed override',()=>{
  const d=phoneBoard();
  const state={...d.state,identity:{...d.state.identity!,fb:450.09},
    overrides:{since:0,epoch:d.state.epoch,nextRead:0,pending:null,error:null},
    values:{...d.state.values,mfo:{at:0,status:0,value:0.5}}};
  d.state=state;
  expect(d.intent(press).allowed).toBe(true);
  d.answer(reply,()=>motionLines(d).some(line=>line.includes('G91 G1')));
  expect(motionLines(d)).toContain('G21 G91 G1 X0.2083 F500');
});

it.each([[0,150,151],[29880,29999,30000]])('checks the final transport write for a piece queued at %i', (at,last,late)=>{
  const d=phoneBoard();
  d.intent(press);
  d.answer(reply,()=>motionLines(d).some(line=>line.includes('G91 G1')));
  const motion=d.state.motion!;
  const jog=motion.jog!;
  const emitted={...d.state,motion:{...motion,jog:{...jog,until:at+250,
    phone:{...jog.phone!,due:at+100,end:30000}}}};
  const item={emitted,seq:emitted.writing!.seq,epoch:emitted.epoch,motion:'jog' as const,
    bytes:new TextEncoder().encode('G21 G91 G1 X0.4166 F500\n')};
  const check=(now:number)=>checkQueuedLine(workspaceRuntime,[emitted,emitted,d.config.release,item],now);
  expect(check(last)).toBeUndefined();
  expect(check(late)).toMatchObject({kind:'denied'});
});
it.each([false,true])('repeats on the next answer after a phone stop, planner drained: %s',drained=>{
  const d=firstFive();
  if(drained){
    d.written();
    d.line(num('qr',32));
    expect(d.writing).toBe('gc');
  }
  d.written();
  if(drained) d.written();
  const count=motionLines(d).length;
  d.intent({intent:'stopJob'});
  expect(realtimeNames(d)).toEqual(['feedhold']);
  if(drained) d.line(OK);
  d.line(drained?OK:num('qr',27));
  expect(realtimeNames(d)).toEqual(['feedhold','feedhold']);
  expect(motionLines(d)).toHaveLength(count);
  d.answer(answers({stat:num('stat',6),hold:num('hold',6)}),()=>d.realtime().includes(37));
  expect(realtimeNames(d)).toEqual(['feedhold','feedhold','flush']);
  d.answer(answers());
  expect(realtimeNames(d)).toEqual(['feedhold','feedhold','flush']);
});
function two(){
  const d=first();
  expect(d.writing).toBe('gc');
  d.written();
  expect(d.state.expected.map(e=>e.token)).toEqual(['gc','gc']);
  expect(d.writing).toBeUndefined();
  return d;
}

it.each([{intent:'feedhold',release:true,owner},{intent:'feedhold'},{intent:'stopJob'}] as const)(
  'waits for the last piece before repeating %j',stop=>{
    const d=two();
    d.intent(stop);
    d.line(OK);
    expect(realtimeNames(d)).toEqual(['feedhold']);
    expect(d.writing).toBeUndefined();
    d.line(OK);
    expect(realtimeNames(d)).toEqual(['feedhold','feedhold']);
    expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(2);
    expect(d.writing).toBe('stat');
  });

it('does not move the second deadline when replacing the first piece',()=>{
  const d=two();
  d.at=140;
  d.line(OK);
  expect(d.state.motion?.jog?.phone).toMatchObject({count:3,due:100});
  d.written();
  d.at=151;
  d.line(OK);
  expect(realtimeNames(d)).toEqual(['feedhold']);
  d.line(OK);
  expect(realtimeNames(d)).toEqual(['feedhold','feedhold']);
  expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(3);
});

it('stops on a refused first piece and repeats on the second answer',()=>{
  const d=two();
  d.line('{"r":{},"f":[3,13,10]}');
  expect(realtimeNames(d)).toEqual(['feedhold']);
  expect(d.writing).toBeUndefined();
  d.line(OK);
  expect(realtimeNames(d)).toEqual(['feedhold','feedhold']);
  expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(2);
});

it('checks smoothness separately from the tighter first poll deadline',()=>{
  expect(smoothStart(199,100)).toBe(true);
  expect(smoothStart(201,100)).toBe(false);
});

it.each([[100,150,true],[100,151,false],[150,133,true],[150,134,false]] as const)(
  'preflight at %i percent after %i ms', (percent,elapsed,allowed)=>{
    const d=phoneBoard();
    const state={...d.state,identity:{...d.state.identity!,fb:450.09},
      overrides:{since:0,epoch:d.state.epoch,nextRead:0,pending:null,error:null},
      values:{...d.state.values,mfo:{at:0,status:0,value:percent/100}}};
    d.state=state;
    d.intent(press);
    d.answer(reply,t=>t==='stat');
    d.at=elapsed;
    d.answer(reply,()=>!!realtimeNames(d).length || !!d.state.motion?.jog?.sent);
    expect(motionLines(d).some(l=>l.includes('G91'))).toBe(allowed);
    if(!allowed) expect(d.state.motion?.phoneRefusal).toBe('slowBoard');
  });
it.each(['busy','unknown'] as const)('refuses a phone start with override %s at the session boundary',mode=>{
  const d=phoneBoard();
  const state={...d.state,identity:{...d.state.identity!,fb:450.09},
    overrides:{since:0,epoch:d.state.epoch,nextRead:0,pending:mode==='busy'?'mfo':null,error:null},
    values:{...d.state.values,mfo:{at:0,status:0,value:mode==='busy'?1:null}}};
  d.state=state;
  expect(d.intent(press).allowed).toBe(false);
  expect(d.state.motion).toBeNull();
  expect(d.writing).toBeUndefined();
});

it('the writer itself holds a third queued phone line until an answer',()=>{
  const d=first(false);
  // Bypass the producer's two-piece limit. Complete transport writes only.
  const second=d.state.queue[0]!;
  expect(second.phonePieceAt).toBeDefined();
  const third={...second,phonePieceAt:d.at+1};
  d.state={...d.state,queue:[second,third]};
  d.written();
  expect(d.writing).toBe('gc');
  d.written();
  expect(d.state.expected.map(e=>e.token)).toEqual(['gc','gc']);
  expect(d.writing).toBeUndefined();
  expect(d.state.queue).toEqual([third]);
  d.at+=2;
  d.line(OK);
  expect(d.state.writing?.phonePieceAt).toBe(third.phonePieceAt);
});

it('rejects phone travel on 450.08 before any write even bypassing grants',()=>{
  const d=phoneBoard(undefined,450.08);
  expect(d.intent(press).allowed).toBe(false);
  expect(d.writing).toBeUndefined();
  expect(d.state.motion).toBeNull();
});
it('fails closed for absent and nonfinite firmware',()=>{
  for(const identity of [null,{fb:Infinity},{fb:NaN}]){
    const d=phoneBoard();
    d.state={...d.state,identity};
    expect(d.intent(press).allowed).toBe(false);
    expect(d.writing).toBeUndefined();
  }
});

it.each(['pending','readback','unknown','raised','lowered'] as const)(
  'releases the phone hold before topping up when the computer feed override is %s',mode=>{
    const d=two();
    const state={...d.state,
      overrides:{since:0,epoch:d.state.epoch,nextRead:0,error:null,
        pending:mode==='pending'?'{"rt":{"mfo":1.5}}':null,
        ...(mode==='readback'?{feedCheck:{at:1}}:{})},
      values:{...d.state.values,mfo:{at:1,status:0,value:
        mode==='unknown'?null:mode==='raised'?1.5:mode==='lowered'?0.5:1}}};
    d.state=state;
    d.line(OK);
    expect(realtimeNames(d)).toEqual(['feedhold']);
    d.line(OK);
    expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(2);
  });

it.each(['unknown','written'] as const)('refuses both first pieces with NeedsPc if feed is %s during the start poll',mode=>{
  const d=phoneBoard();
  d.intent(press);
  d.answer(reply,t=>t==='stat');
  const state={...d.state,
    overrides:{since:0,epoch:d.state.epoch,nextRead:0,pending:null,error:null,
      ...(mode==='written'?{feedCheck:{at:1}}:{})},
    values:{...d.state.values,mfo:{at:0,status:0,value:mode==='written'?1:null}}};
  d.state=state;
  d.answer(reply,()=>realtimeNames(d).length>0 || motionLines(d).some(l=>l.includes('G91')));
  expect(realtimeNames(d)).toContain('feedhold');
  expect(motionLines(d).join(' ')).not.toContain('G91');
  expect(d.state.motion).toMatchObject({phoneRefusal:'slowBoard',refusal:'Finish this on the computer.'});
});

it('blocks an emitted phone piece and drops the queued one on a feed change',()=>{
  const d=first(false);
  const emitted=d.state;
  const item={emitted,seq:emitted.writing!.seq,epoch:emitted.epoch,motion:'jog' as const,
    bytes:new TextEncoder().encode('G21 G91 G1 X0.4166 F500\n')};
  d.state={...emitted,values:{...emitted.values,mfo:{at:1,status:0,value:1.5}}};
  expect(checkQueuedLine(workspaceRuntime,[d.state,emitted,d.config.release,item],1)).toMatchObject({kind:'denied'});
  d.written();
  expect(realtimeNames(d)).toContain('feedhold');
  expect(motionLines(d).filter(l=>l.includes('G91'))).toHaveLength(1);
});
