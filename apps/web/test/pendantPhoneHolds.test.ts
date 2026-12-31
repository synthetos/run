import {expect,it,vi} from 'vitest';
import {ArmGate} from '../src/machine-worker/pendant/armGate.ts';
import {TickBook} from '../src/machine-worker/pendant/ticks.ts';
import {controlPhone} from '../src/machine-worker/pendant/holdGrant.ts';
import {phoneHolds} from '../src/machine-worker/pendant/phoneHolds.ts';

function fixture(percent=100){
  const state={machine:7,staging:true,safe:true,locked:true,epoch:1,report:0,motion:false};
  const gate=new ArmGate({state:()=>state,release:()=>hold?.end(),raise:vi.fn(),indicator:vi.fn(),result:vi.fn()});
  const input={...state,kind:2,features:5,axes:7,quality:true,direct:true,percent,firmware:true,admitted:true,
    limits:{jm:20,vm:500,fr:600}};
  const ticks=new TickBook({release:vi.fn(),end:vi.fn()});
  const send=vi.fn();
  const peer=controlPhone(gate,{session:'one',ticks,read:()=>input,send});
  const request=vi.fn(()=>({allowed:true}));
  const notify=vi.fn();
  let now=0;
  const hold=phoneHolds(peer,{pendantId:'a',n:5,request,notify,now:()=>now,machine:()=>state.machine});
  peer.path(1,true,0);
  for(let i=0;i<20;i++){
    now=i*50;
    const tick=ticks.tick(1,i,now)!;
    now+=20;
    ticks.echo(1,tick,now);
  }
  now=1000;
  peer.refresh(now);
  const arm=ticks.tick(1,20,now)!;
  now+=30;
  expect(peer.arm({...arm,cmdId:1,machine:7,grantGen:send.mock.calls.at(-1)![0].gen},1,now)?.result).toBe(1);
  function frame(at:number,gesture=1,age=30){
    now=at;
    const tick=ticks.tick(1,at,at)!;
    now+=age;
    return {...tick,id:2,gesture,dir:1,feed:432000,machine:7};
  }
  return {gate,peer,input,ticks,frame,hold,request,notify,send,at:(t:number)=>{now=t;}};
}

it('uses the original tick time, never receipt time or a Keep, even when no timer fired',()=>{
  const {hold,frame,request,peer,at}=fixture();
  const row=frame(1050,1,100);
  hold.receive(row,1);
  expect(request).toHaveBeenCalledWith({intent:'jog',axes:{x:1},feed:432,distanceMm:null,until:1300,
    owner:{pendantId:'a',n:5,gesture:1}});
  peer.frame(1250);
  at(1299);
  hold.check();
  expect(request).toHaveBeenCalledOnce();
  at(1300);
  hold.check();
  expect(request).toHaveBeenLastCalledWith({intent:'feedhold',release:true,owner:{pendantId:'a',n:5,gesture:1}});
  hold.receive(frame(1310),1);
  expect(request).toHaveBeenCalledTimes(2);
});

it('does not start on a 101 ms echo and buries a release that beats the press',()=>{
  const {hold,frame,request,peer}=fixture();
  hold.receive(frame(1050,1,101),1);
  expect(request).not.toHaveBeenCalled();
  hold.release(1);
  const replay=frame(1200);
  peer.echo(1,replay,1230);
  hold.receive(replay,1);
  hold.release(2);
  hold.receive(frame(1240,2),1);
  expect(request).not.toHaveBeenCalled();
  hold.receive(frame(1280,3),1);
  expect(request).toHaveBeenCalledOnce();
});

it.each(['locked','safe','admitted','percent','limits','quality'] as const)('refreshes %s and never revives an old gesture',key=>{
  const {hold,frame,input,request,send}=fixture();
  hold.receive(frame(1050),1);
  const old=frame(1100);
  const before=send.mock.calls.at(-1)![0].gen;
  if(key==='percent') input.percent=90;
  else if(key==='limits') input.limits.jm=0;
  else input[key]=false;
  hold.check();
  expect(send.mock.calls.at(-1)![0].gen).toBeGreaterThan(before);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({intent:'feedhold'}));
  hold.receive(old,1);
  expect(request).toHaveBeenCalledTimes(2);
});

it('a continuing press cannot run past thirty seconds, even with fresh 20 Hz frames',()=>{
  const {hold,frame,request}=fixture();
  for(let i=0;i<=602;i++) hold.receive(frame(1050+i*50),1);
  expect(request).toHaveBeenCalledTimes(601);
  expect(request.mock.calls.at(-1)).toEqual([expect.objectContaining({intent:'feedhold'})]);
});

it.each([{dir:9,feed:433000},{dir:6,feed:499000},{machine:8},{dir:11},{feed:0}])(
  'refuses a first press outside current limits %j',change=>{
    const {hold,frame,request}=fixture();
    hold.receive({...frame(1050),...change},1);
    hold.receive(frame(1100),1);
    expect(request).not.toHaveBeenCalled();
  });

it('a generation change releases once and only a higher id may use fresh proof',()=>{
  const {hold,ticks,frame,request}=fixture();
  hold.receive(frame(1050),1);
  const old=frame(1100);
  ticks.raise();
  expect(request).toHaveBeenCalledTimes(2);
  hold.receive(old,1);
  hold.receive(frame(1150),1);
  expect(request).toHaveBeenCalledTimes(2);
  hold.receive(frame(1200,2),1);
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([299,300,301])('bounds the age-only wait at %i ms',delay=>{
  const {hold,frame,request}=fixture();
  hold.receive(frame(1050,1,101),1);
  hold.receive(frame(1151+delay-30),1);
  expect(request).toHaveBeenCalledTimes(delay<=300?1:0);
});

it('retires an id on direction change, even on the same tick',()=>{
  const {hold,frame,request}=fixture();
  hold.receive(frame(1050),1);
  hold.receive({...frame(1100),dir:2},1);
  hold.receive(frame(1150),1);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({intent:'feedhold'}));
});
it('requires a fresh probe and tick for renewal and ignores an older probe',()=>{
  const {hold,frame,request}=fixture();
  const row=frame(1050);
  hold.receive(row,1);
  hold.receive({...frame(1100),probe:row.probe},1);
  hold.receive({...row,probe:1101},1);
  hold.receive({...row,dir:3,probe:1049},1);
  expect(request).toHaveBeenCalledOnce();
  hold.receive(frame(1150),1);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({renew:true,until:1400}));
});

it('never applies a pending press after a generation change',()=>{
  const {hold,frame,request,ticks}=fixture();
  hold.receive(frame(1050,1,101),1);
  ticks.raise();
  hold.receive(frame(1200),1);
  expect(request).not.toHaveBeenCalled();
});

it('does not use the start-only age limit for renewal',()=>{
  const {hold,frame,request}=fixture();
  hold.receive(frame(1050),1);
  hold.receive(frame(1100,1,101),1);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({renew:true,until:1350}));
});
it('keeps arming through quality loss, requires recovery and a fresh press',()=>{
  const {gate,hold,peer,frame,ticks,send,request,at}=fixture();
  hold.receive(frame(1050),1);
  for(let i=0;i<4;i++) ticks.tick(1,i,1100+i*50);
  at(1400);
  hold.check();
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({intent:'feedhold'}));
  expect(gate.owner(1400)).toBe('one');
  expect(send.mock.calls.at(-1)![0].caps).toBe(7);
  for(let i=1400;i<5700;i+=50){
    const row=frame(i);
    peer.frame(i+30);
    peer.echo(1,row,i+30);
    hold.check();
    hold.receive(row,1);
  }
  expect(send.mock.calls.at(-1)![0].caps).toBe(23);
  expect(request).toHaveBeenCalledTimes(2);
  hold.receive(frame(5700,2),1);
  expect(request).toHaveBeenCalledTimes(3);
});

it('dropped realtime traffic updates liveness only',()=>{
  const {hold,peer,frame,request,ticks,at}=fixture();
  hold.receive(frame(1050),1);
  const before=ticks.samples(1080);
  for(let i=1081;i<1300;i++) peer.frame(i);
  expect(ticks.samples(1300)).toEqual(before);
  at(1300);
  hold.check();
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({intent:'feedhold'}));
});
it('counts 150 percent once against the 432 mm/min physical cap',()=>{
  const {frame,send,hold,request}=fixture(150);
  expect(send.mock.calls.at(-1)![0].capX).toBe(432000);
  hold.receive({...frame(1050),feed:289000},1);
  expect(request).not.toHaveBeenCalled();
  hold.receive({...frame(1100,2),feed:288000},1);
  expect(request).toHaveBeenCalledWith(expect.objectContaining({intent:'jog',feed:288}));
});

it('retires a gesture across direct reconnection and rearming in the same session',()=>{
  const {hold,frame,request,peer,ticks,send,at}=fixture();
  hold.receive(frame(1050,7),1);
  expect(request).toHaveBeenCalledOnce();
  at(1100);
  peer.path(1,false,1100);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({intent:'feedhold'}));
  peer.path(2,true,1150);
  // Rebuild the sample window and satisfy the two-second recovery interval.
  for(let t=1150;t<4150;t+=50){
    const tick=ticks.tick(2,t,t)!;
    peer.echo(2,tick,t+20);
  }
  peer.refresh(4150);
  const arm=ticks.tick(2,4150,4150)!;
  const grantGen=send.mock.calls.at(-1)![0].gen;
  expect(peer.arm({...arm,cmdId:2,machine:7,grantGen},2,4180)?.result).toBe(1);
  for(const [gesture,t] of [[7,4200],[6,4250],[8,4300]] as const){
    const tick=ticks.tick(2,t,t)!;
    at(t+30);
    hold.receive({...tick,id:2,gesture,dir:1,feed:432000,machine:7},2);
    expect(request).toHaveBeenCalledTimes(gesture===8?3:2);
  }
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    intent:'jog',owner:{pendantId:'a',n:5,gesture:8},
  }));
});
it('an override ends the hold but keeps arming for a new press at the adjusted speed',()=>{
  const {gate,hold,input,frame,request,at}=fixture();
  hold.receive(frame(1050),1);
  input.percent=150;
  at(1090);
  hold.check();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({intent:'feedhold',release:true}));
  expect(gate.owner(1090)).toBe('one');
  hold.receive({...frame(1100),feed:288000},1);
  hold.receive({...frame(1150,2),feed:289000},1);
  expect(request).toHaveBeenCalledTimes(2);
  hold.receive({...frame(1200,3),feed:288000},1);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    intent:'jog',feed:288,owner:{pendantId:'a',n:5,gesture:3},
  }));
});
