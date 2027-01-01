import { beforeEach,expect,it } from 'vitest';
import {pendingPlan} from '../src/workspace/settings/pending.ts';
import {boardView} from './boardViews.ts';
import {clearDraft,stepsPerUnit} from '../src/workspace/boardFacts.ts';
import {setupFor} from '../src/workspace/views/board/setup/editor.ts';
import {describeChange} from '../src/workspace/views/board/setup/words.ts';
import {beltTravel, rememberOutside, motorTravel, axisLimit, externalSteps, speedLimit, screwTravel} from '../src/workspace/views/board/setup/scaling.ts';
import {travelPerTurn} from '../src/workspace/views/board/setup/drives.ts';

const settings={'1ma':0,'1sa':1.8,'1mi':8,'1tr':1.25,'1pm':2,xam:1,xvm:800};
beforeEach(()=>clearDraft());
const editor=()=>setupFor(boardView({settings}))!;

it('matches pulses for a full revolution and for one unit, using the actual stored float32',()=>{
 const driver=editor().board.driver!;
 for(const angle of [1.8,0.9,0.45]) {
  for(let divisor=1; divisor<=256; divisor++) {
   const pulses=360/angle*divisor;
   const encoded=externalSteps(driver,angle,divisor);
   const ideal=angle*8/divisor;
   if(angle===0.45){
    expect(encoded).toBeNull();
    continue;
   }
   expect(encoded?.micro).toBe(8);
   expect(encoded?.angle).toBe(Number(ideal.toFixed(8)));
   for(const pitch of [1.25,2,4,5,6.35,8,10,32,40,72,123.456]){
    const stored=Math.fround(encoded!.angle);
    const actual=Math.fround(360*encoded!.micro/Math.fround(stored*Math.fround(pitch)));
    expect(Math.abs(actual/(pulses/pitch)-1)).toBeLessThanOrEqual(0.0001);
    expect(Math.abs(pulses/actual/pitch-1)).toBeLessThanOrEqual(0.0001);
   }
  }
 }
 for(const n of [0,1.5,-4,Infinity,NaN,10000000000])expect(externalSteps(driver,1.8,n)).toBeNull();
 expect(screwTravel(5,true)).toBe(0.2);
 expect(screwTravel(5,false)).toBe(5);
 expect(travelPerTurn({kind:'belt',teeth:36,pitch:2})).toBe(72);
});

it('includes the actual angle in the write review and only names a binding speed limit',()=>{
 const e=editor();
 const driver=e.board.driver!;
 const {angle,micro}=externalSteps(driver,1.8,16)!;
 expect(e.change({'1sa':angle,'1mi':micro})).toBe(true);
 const next=editor();
 expect(describeChange(next,next.read,next.draft,'1sa')).toMatchObject({to:'0.9°'});
 expect(speedLimit(driver,2560,800)).toBeNull();
 expect(speedLimit(driver,5120,800)).toBe(527);
 expect(speedLimit(driver,5120,527)).toBeNull();
});

it('keeps all on-board angles and hardware divisions exact for each pitch',()=>{
 const e=editor();
 const def=e.defs.tokens.get('1mi')!;
 const choices=def.values!.filter(o=>!def.write?.hwAllowed || def.write.hwAllowed.includes(o.value));
 expect(choices.map(o=>o.value)).toEqual([1,2,4,8]);
 for(const angle of e.board.driver!.angles)for(const {value} of choices) {
   for(const pitch of [1.25,2,4,5,6.35,8,10,32,40,72,123.456]){
     const pulses=360/angle*value;
     expect(stepsPerUnit(angle,value,pitch)!*pitch).toBeCloseTo(pulses,9);
   }
 }
});

it('uses the slowest motor mapped to the axis only where firmware limits the rate',()=>{
 const {board}=editor();
 const axis=board.axes.find(a=>a.value===0)!;
 const pair={...settings,'2ma':0,'2sa':0.45,'2mi':8,'2tr':1.25};
 expect(axisLimit({board,values:pair,inches:false},axis,450.01)).toBeNull();
 expect(axisLimit({board,values:pair,inches:false},axis,450.02)).toBe(527);
 expect(axisLimit({board,values:pair,inches:true},axis,450.09)).toBeNull();
 expect(axisLimit({board,values:{...pair,'2ma':1},inches:false},axis,450.09)).toBeNull();
 expect(axisLimit({board,values:{...pair,xam:2},inches:false},axis,450.09)).toBeNull();
});

it('reads five turns per inch as 0.2 in, without enabling a length write in G20',()=>{
 const inch=setupFor(boardView({unit:0,settings:{...settings,'1tr':0.2}}))!;
 expect(screwTravel(5,inch.inches)).toBe(inch.values['1tr']);
 expect(inch.editable('1tr')).toBe(false);
 expect(inch.change({'1tr':0.5})).toBe(false);
});

it('converts a cached millimetre reading for display after G20 without relabelling rotary travel',()=>{
 const {board}=editor();
 const read={...settings,'1tr':5.08,'2ma':3,'2tr':360};
 const inch=motorTravel(board,read,1,true);
 expect(inch).toMatchObject({'1tr':0.2,'2tr':360});
 expect(motorTravel(board,inch,0,false)).toEqual(read);
 expect(read['1tr']).toBe(5.08);
});

it('names the encoded angle even if only the microstep setting will be written',()=>{
 const read={...settings,'1sa':0.9,'1mi':4};
 const draft={'1mi':8};
 rememberOutside(draft,'1sa',{physical:1.8,divisor:16,previousMicro:4,epoch:1});
 expect(describeChange(editor(),read,draft,'1mi')?.to).toBe('1/8 · 0.9°');
});

it('stages the same decimal from belt teeth and direct travel entry',()=>{
 expect(beltTravel(20,6.1728)).toBe(123.456);
 expect(beltTravel(36,2.01234)).toBe(72.44424);
 expect(beltTravel(16.5,2)).toBeNull();
 expect(beltTravel(20,0)).toBeNull();
});

it('separates precision on the wire from the three-place board report',()=>{
 const driver=editor().board.driver!;
 const common=Array.from({length:255},(_,i)=>i+2);
 const accepted=(angle:number)=>common.filter(n=>externalSteps(driver,angle,n)!==null);
 expect(accepted(1.8)).toEqual(common);
 expect(accepted(0.9)).toEqual(common);
 const stored=Math.fround(0.9*8/256);
 expect(Math.abs(360*8/stored/102400-1)).toBeLessThan(0.0001);
 expect(Math.abs(360*8/Number(stored.toFixed(3))/102400-1)).toBeGreaterThan(0.0001);
});

it('keeps a typed angle even when the board reports the same three digits',()=>{
  for (const [read, angle] of [[0.028,0.028125],[0.9,0.9]] as const) {
    clearDraft();
    const e=setupFor(boardView({settings:{...settings,'1sa':read}}))!;
    expect(e.change({'1sa':angle,'1mi':8},'1sa')).toBe(true);
    expect(pendingPlan(e.view)).toMatchObject({ok:true,changes:[{key:'1sa',from:read,to:angle}]});
  }
});

it('reads six places and preserves all six on a write back',()=>{
  const read=0.028125;
  const e=setupFor(boardView({settings:{...settings,'1sa':read}}))!;
  expect(e.read['1sa']).toBe(read);
  expect(e.change({'1sa':read},'1sa')).toBe(true);
  expect(pendingPlan(e.view)).toMatchObject({ok:true,changes:[{key:'1sa',from:read,to:read}]});
});
