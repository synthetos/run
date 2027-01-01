import {expect,it,vi} from 'vitest';
import {phoneBoard,realtimeNames} from '../../../packages/machine/test/motionHarness.ts';
import {ArmGate, type ArmState} from '../src/machine-worker/pendant/armGate.ts';

const rest = {seq:1,vel:0,qr:32};
function fixture(){
  const state:ArmState={staging:true,locked:true,safe:true,machine:42,epoch:8,motion:false,report:0};
  const release=vi.fn(),indicator=vi.fn(),result=vi.fn(),raise=vi.fn();
  const gate=new ArmGate({state:()=>state,release,indicator,result,raise});
  const peer={kind:2,features:5,path:2,grant:4,caps:23,direct:true,quality:true,known:true};
  const a=gate.open('a',()=>peer);
  const b=gate.open('b',()=>peer);
  const arm={cmdId:1,machine:42,grantGen:4,path:2,current:true,age:1000,channel:'cmd' as const};
  return {state,release,indicator,result,raise,gate,a,b,peer,arm};
}

it('releases A at 500 and waits for a later board report with both rest facts before authorizing B',()=>{
  const {a,b,release,gate,state,arm,indicator,result}=fixture();
  const board=phoneBoard();
  const owner={pendantId:'a',n:1,gesture:1};
  expect(a.arm(arm,0).result).toBe(1);
  expect(indicator).toHaveBeenCalledWith('a');
  expect(board.intent({intent:'jog',axes:{x:1},distanceMm:null,feed:500,owner,until:250}).allowed).toBe(true);
  state.motion=true;
  release.mockImplementation(()=>board.intent({intent:'feedhold',release:true,owner}));
  const mark=board.effects.length;
  expect(b.arm(arm,20).result).toBe(5);
  expect(release).toHaveBeenCalledWith('a',9);
  expect(realtimeNames(board,mark)).toContain('feedhold');
  expect(gate.owner(21)).toBeNull();
  gate.report(rest,22);
  state.motion=false;
  state.report=2;
  gate.report({...rest,seq:2},23);
  gate.report({...rest,seq:3,vel:1},24);
  gate.report({...rest,seq:4,qr:31},25);
  expect(gate.owner(25)).toBeNull();
  expect(indicator.mock.calls).toEqual([['a'],[null]]);
  gate.report({...rest,seq:5},26);
  expect(gate.owner(26)).toBe('b');
  expect(result).toHaveBeenLastCalledWith('b',{id:67,cmdId:1,result:1,reason:0});
  expect(a.arm(arm,27).result).toBe(1);
  expect(gate.owner(27)).toBe('b');
  expect(indicator.mock.calls).toEqual([['a'],[null],['b']]);
  expect(a.arm({...arm,cmdId:2},28).result).toBe(5);
  gate.report({...rest,seq:6},29);
  expect(gate.owner(29)).toBe('a');
});

it.each([{direct:false},{quality:false},{known:false},{grant:3},{kind:1},{features:4},{caps:7},{path:1}])(
  'invalid B leaves A untouched %j',bad=>{
    const {gate,peer,a,arm,release}=fixture();
    a.arm(arm,0);
    const badPhone=gate.open('other',()=>({...peer,...bad}));
    expect(badPhone.arm(arm,10).result).toBe(2);
    expect(gate.owner(10)).toBe('a');
    expect(release).not.toHaveBeenCalled();
  });

it('refuses stale echoes, a different machine, relay, stale generation and early disarm',()=>{
  const {a,b,arm,gate}=fixture();
  a.arm(arm,0);
  b.disarm(1);
  expect(b.arm(arm,1).reason).toBe(24);
  expect(b.arm({...arm,cmdId:2,age:1001},2).result).toBe(3);
  expect(b.arm({...arm,cmdId:3,current:false},3).result).toBe(3);
  expect(b.arm({...arm,cmdId:4,machine:1},4).reason).toBe(5);
  expect(b.arm({...arm,cmdId:5,channel:'relay'},5).reason).toBe(11);
  expect(gate.owner(6)).toBe('a');
});

it('expires on the event before processing a late report, even with no timer',()=>{
  const {a,b,arm,gate}=fixture();
  a.arm(arm,0); b.arm(arm,10);
  b.frame(1510);
  gate.report(rest,3010);
  expect(gate.owner(3010)).toBeNull();
  expect(b.query(1)).toMatchObject({result:2,reason:4});
});

it('checks silence before refreshing, and Keep never renews five minutes of inactivity',()=>{
  const {a,arm,gate}=fixture();
  a.arm(arm,0);
  a.frame(2000);
  expect(gate.owner(2000)).toBeNull();
  a.arm({...arm,cmdId:2},3000);
  a.disarm(1);
  for(let t=4000;t<303000;t+=1000)a.frame(t);
  expect(gate.owner(302999)).toBe('a');
  expect(gate.owner(303000)).toBeNull();
});

it.each(['pageMotion','settings','alarm','lost','freeze','resume','discarded','clock','protocol','stop'] as const)(
  '%s cancels a waiting arm and cannot resurrect it',event=>{
    const {a,b,arm,gate}=fixture();
    a.arm(arm,0);b.arm(arm,1);
    gate.lapse(event);
    gate.report(rest,2);
    expect(gate.owner(2)).toBeNull();
    expect(b.query(1).result).toBe(2);
  });

it.each([{epoch:9},{machine:4},{safe:false},{locked:false},{staging:false}])('withdraws on board change %j',change=>{
  const {a,arm,state,gate}=fixture();
  a.arm(arm,0);
  Object.assign(state,change);
  expect(gate.owner(1)).toBeNull();
});

it('ends pending or active admission on grant loss, screen exit or close',()=>{
  const {a,b,peer,arm,gate}=fixture();
  a.arm(arm,0);b.arm(arm,1);
  peer.grant++;
  gate.report(rest,3);
  expect(gate.owner(3)).toBeNull();
  a.arm({...arm,cmdId:2,grantGen:5},4);
  a.disarm(2);
  expect(gate.owner(5)).toBeNull();
  a.arm({...arm,cmdId:3,grantGen:5},6);
  a.close();
  expect(gate.owner(7)).toBeNull();
  expect(a.arm({...arm,cmdId:4,grantGen:5},8).result).toBe(2);
});
it('does not let a new slide bypass the missing rest proof after timeout',()=>{
  const {a,b,arm,gate}=fixture();
  a.arm(arm,0);
  b.arm(arm,10);
  b.frame(1800);
  expect(gate.owner(3010)).toBeNull();
  expect(b.arm({...arm,cmdId:2},3011).result).toBe(2);
  gate.report(rest,3012);
  expect(gate.owner(3012)).toBeNull();
  expect(b.arm({...arm,cmdId:3},3013).result).toBe(1);
});

it('queries seal gaps, and an evicted result is unknown rather than never received',()=>{
  const {a,arm}=fixture();
  expect(a.query(2).result).toBe(4);
  expect(a.arm({...arm,cmdId:2},1).result).toBe(4);
  for(let cmdId=3;cmdId<=260;cmdId++) a.arm({...arm,cmdId,age:5000},cmdId);
  expect(a.query(3).result).toBe(6);
  expect(a.query(260).result).toBe(3);
});

it('cancels a pending arm when motion restarts after the handover baseline',()=>{
  const {a,b,arm,gate,state}=fixture();
  a.arm(arm,0);
  state.motion=true;
  expect(b.arm(arm,1).result).toBe(5);
  state.motion=false;
  gate.report(rest,2);
  state.motion=true;
  gate.check(3);
  expect(b.query(1)).toMatchObject({result:2,reason:13});
  state.motion=false;
  gate.report({...rest,seq:2},4);
  expect(b.arm({...arm,cmdId:2},4).result).toBe(2);
  gate.report({...rest,seq:3},5);
  expect(gate.owner(5)).toBeNull();
  expect(b.arm({...arm,cmdId:3},6).result).toBe(1);
  expect(gate.owner(6)).toBe('b');
});

it('replays an old success after disarm without granting or publishing control again',()=>{
  const {a,arm,gate,indicator}=fixture();
  const receipt=a.arm(arm,0);
  a.disarm(1);
  indicator.mockClear();
  expect(a.arm(arm,1)).toEqual(receipt);
  expect(gate.owner(1)).toBeNull();
  expect(indicator).not.toHaveBeenCalled();
});

it('a quality dip alone keeps the current owner but refuses a new slide',()=>{
  const {gate,peer,a,b,arm}=fixture();
  expect(a.arm(arm,0).result).toBe(1);
  peer.quality=false;
  expect(gate.owner(1)).toBe('a');
  expect(b.arm(arm,2)).toMatchObject({result:2,reason:10});
  expect(gate.owner(3)).toBe('a');
  peer.caps=7;
  expect(gate.owner(4)).toBeNull();
});
