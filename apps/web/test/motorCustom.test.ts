import { beforeEach,expect,it,vi } from 'vitest';
import {boardView} from './boardViews.ts';
import {clearDraft,stepsPerUnit} from '../src/workspace/boardFacts.ts';
import {setupFor} from '../src/workspace/views/board/setup/editor.ts';
import {describeChange} from '../src/workspace/views/board/setup/words.ts';
import {beltTravel, rememberOutside, motorTravel, customMotors, axisLimit, externalSteps, speedLimit, screwTravel} from '../src/workspace/views/board/setup/scaling.ts';
import {travelPerTurn} from '../src/workspace/views/board/setup/drives.ts';

const settings={'1ma':0,'1sa':1.8,'1mi':8,'1tr':1.25,'1pm':2,xam:1,xvm:800};
beforeEach(()=>clearDraft());
const editor=()=>setupFor(boardView({settings}))!;

it('matches pulses for a full revolution and for one unit, including the encoded board readings',()=>{
 const driver=editor().board.driver!;
 for(const angle of [1.8,0.9,0.45]) {
  for(const divisor of [1,2,4,8,16,32,64,128,3,5,10,25]) {
   const pulses=360/angle*divisor;
   const encoded=externalSteps(driver,angle,divisor);
   if(angle===0.45 || !Number.isInteger(angle*8000/divisor)){
    expect(encoded).toBeNull();
    continue;
   }
   expect(encoded).toEqual({angle:(angle*8000/divisor)/1000,micro:8});
   for(const pitch of [1.25,2,4,5,6.35,8,10,32,40,72,123.456]){
    const actual=stepsPerUnit(encoded!.angle,encoded!.micro,pitch)!;
    expect(actual).toBeCloseTo(pulses/pitch,9);
    expect(pulses/actual).toBeCloseTo(pitch,10);
   }
  }
 }
 for(const n of [0,1.5,-4,Infinity,NaN,256])expect(externalSteps(driver,1.8,n)).toBeNull();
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

it('never exposes custom controls on the production host',()=>{
 for(const [hostname,allowed] of [['run.synthetos.com',false],['staging.run.synthetos.com',true],['staging.run.synthetos.com.example',false]] as const){
   vi.stubGlobal('location',{hostname});
   try { expect(customMotors()).toBe(allowed); } finally { vi.unstubAllGlobals(); }
 }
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
