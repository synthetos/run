import {expect,it,vi} from 'vitest';
import {feedAtToolChange} from '../../../packages/machine/test/overridesFixture.ts';
import {overrideView} from '../../../packages/machine/src/session/overrides/model.ts';
import {harness} from '../../../packages/machine/test/sessionHarness.ts';
import {JOBS_RELEASE_NO_FI,runUntil,start,writes} from '../../../packages/machine/test/jobHarness.ts';
import {PORT} from '../../../packages/machine/test/simTransport.ts';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {holdHost} from '../src/machine-worker/pendant/holdHost.ts';
import {TickBook} from '../src/machine-worker/pendant/ticks.ts';

const wire={from:'pc',channel:'cmd',axes:7,features:5} as const;
async function setup(extraMs=0,known=true,armFirst=true,fb=450.09){
  const h=harness('en',{device:{start:'ready',rxm:0,build:{fb,fv:0.97,hv:8,layout:10003}},
    session:{phoneControl:true,release:JOBS_RELEASE_NO_FI,manifest:{environment:'staging',builds:[
      {channel:'bench',dialect:'tinyg-en',fb,fbs:null,commit:'e'.repeat(40),note:'test'},
    ]}},faults:{faults:[{kind:'latency',direction:'toHost',fromMs:4500,toMs:5500,extraMs}]}});
  if(known) for(const axis of ['x','y','z']) h.device.settings.setRam(axis+'jm',20);
  const board={locked:true,safe:true,machine:42,axes:7,report:0,staging:true};
  const indicator=vi.fn();
  const now=()=>h.clock.now();
  let refresh=()=>{};
  const observe=(fn:()=>void)=>{refresh=fn;return ()=>{refresh=()=>{};};};
  const host=holdHost(h.session,{observe,now,wall:now,read:()=>board,indicator,result:vi.fn()});
  void h.session.connect(PORT);
  await h.run(3500);
  const pulse=h.session.watchPage();
  pulse(h.session.snapshot.epoch,1,true);
  const send=vi.fn(),event=vi.fn();
  const ticks=new TickBook({release:vi.fn(),end:vi.fn()});
  const phone=host.open({session:'session',pendantId:'a',n:1,kind:2,features:5,ticks,
    admitted:()=>true,send,repeat:vi.fn(),event});
  phone.path(1,true);
  const tick=()=>ticks.tick(1,now(),now())!;
  for(let i=0;i<20;i++){
    const row=tick();
    await h.run(20);
    ticks.echo(1,row,now());
    await h.run(30);
  }
  host.check();
  const grant=send.mock.calls.at(-1)![0];
  const arm=armFirst?phone.arm({...tick(),cmdId:1,machine:42,grantGen:grant.gen},1):undefined;
  await h.run(50);
  const press=(gesture=1)=>phone.receive({...tick(),id:2,machine:42,gesture,dir:1,feed:432000},1);
  return {h,host,refresh,grant,arm,indicator,press,phone,event,board,send,now,ticks};
}

it('takes the actual 450.09 jerk read through Grants into the machine queue',async()=>{
  const {h,grant,arm,press,phone}=await setup();
  expect(grant.capX).toBe(432000);
  expect(arm?.result).toBe(1);
  press();
  await h.run(90);
  const moves=writes(h).filter(w=>w.includes('G91 G1'));
  expect(moves).toEqual(Array(5).fill('G21 G91 G1 X0.36 F432'));
  phone.release(1);
  await h.run(1500);
  expect(writes(h)).toContain('!');
  expect(writes(h).join(' ')).toContain('G90');
});

it('sends no jog request without a known jerk',async()=>{
  const {h,grant,arm,press}=await setup(0,false);
  expect(grant.capX).toBe(0);
  expect(arm?.result).not.toBe(1);
  const request=vi.spyOn(h.session,'request');
  press();
  expect(request).not.toHaveBeenCalled();
});

it('sends HoldRefused NeedsPc for slow serial preflight on the wire',async()=>{
  const {h,press,event}=await setup(35);
  press();
  for(let i=0;i<7;i++){
    await h.run(50);
    press();
  }
  expect(writes(h).join(' ')).not.toContain('G91 G1');
  expect(event).toHaveBeenCalledWith({id:70,code:10,arg:19});
  const bytes=pack(wire,[{...event.mock.calls[0]![0],seq:1}]);
  expect(bytes).toBeTruthy();
  expect(unpack(wire,bytes!)).toMatchObject([{id:70,code:10,arg:19}]);
});

it.each([51,2000])('a timer %i ms late disarms before a burst of delayed frames',async late=>{
  const {host,press,now,h,indicator}=await setup();
  press();
  const due=now()+20;
  await h.run(20+late);
  expect(host.check(due)).toBe(false);
  expect(indicator).toHaveBeenLastCalledWith(null);
  const mark=writes(h).length;
  const request=vi.spyOn(h.session,'request');
  press(2);
  expect(request).not.toHaveBeenCalled();
  await h.run(200);
  expect(writes(h).slice(mark).join(' ')).not.toContain('G91 G1');
});
it.each(['safe','locked'] as const)('observes %s loss without waiting for another frame',async key=>{
  const {press,h,indicator,refresh,board,send,grant}=await setup();
  press();
  await h.run(75);
  board[key]=false;
  refresh();
  expect(send.mock.calls.at(-1)![0]).toMatchObject({caps:7,gen:grant.gen+1});
  expect(indicator).toHaveBeenLastCalledWith(null);
  await h.run(100);
  expect(writes(h)).toContain('!');
});

it.each(['pageMotion','stop','freeze','alarm'] as const)('retires on %s even with continued phone input',async reason=>{
  const {host,press,h,indicator}=await setup();
  press();
  await h.run(80);
  host.lapse(reason);
  expect(indicator).toHaveBeenLastCalledWith(null);
  await h.run(70);
  const mark=writes(h).length;
  press();
  await h.run(300);
  expect(writes(h)).toContain('!');
  expect(writes(h).slice(mark).join(' ')).not.toContain('G91');
});

it('refuses a late poll before the next record even with a silent worker timer',async()=>{
  const {h,host,press,indicator,event}=await setup();
  press();
  await h.run(80);
  const due=h.session.state.motion!.jog!.phone!.due;
  vi.spyOn(h.clock,'now').mockReturnValue(due+51);
  expect(host.check()).toBe(false);
  expect(event).toHaveBeenCalledWith({id:70,code:10,arg:10});
  expect(indicator).toHaveBeenLastCalledWith(null);
});

it('a second Arm releases A, then needs motion end and a later empty report for B',async()=>{
  const {host,now,h,indicator,phone,press,board}=await setup();
  const send=vi.fn();
  const ticks=new TickBook({release:vi.fn(),end:vi.fn()});
  const second=host.open({session:'second',pendantId:'b',n:2,kind:3,features:5,ticks,
    admitted:()=>true,send,repeat:vi.fn(),event:vi.fn()});
  second.path(1,true);
  for(let i=0;i<20;i++){
    const tick=ticks.tick(1,i,now())!;
    press();
    await h.run(50);
    ticks.echo(1,tick,now());
  }
  host.check();
  expect(h.session.state.motion?.phase).toBe('feed');
  const tick=ticks.tick(1,20,now())!;
  const answer=second.arm({...tick,cmdId:1,machine:42,grantGen:send.mock.calls.at(-1)![0].gen},1);
  expect(answer?.result).toBe(5);
  expect(indicator.mock.calls).toEqual([['session'],[null]]);
  host.report({seq:++board.report,vel:0,qr:32});
  await h.run(1000);
  expect(writes(h)).toContain('!');
  expect(h.session.state.motion).toBeNull();
  expect(indicator).toHaveBeenLastCalledWith(null);
  host.report({seq:++board.report,vel:0,qr:32});
  expect(indicator).toHaveBeenLastCalledWith('second');
  phone.close();
  second.close();
  expect(indicator).toHaveBeenLastCalledWith(null);
});
it('points to the computer when the preflight poll expires with no answer',async()=>{
  const {h,host,press,event}=await setup(30);
  press();
  for(let i=0;i<30;i++){
    await h.run(5);
    if(Number.isFinite(h.session.state.motion?.jog?.phone?.due)) break;
    if(i%10===9) press();
  }
  const due=h.session.state.motion!.jog!.phone!.due;
  expect(Number.isFinite(due)).toBe(true);
  vi.spyOn(h.clock,'now').mockReturnValue(due+51);
  expect(host.check()).toBe(false);
  expect(event).toHaveBeenCalledWith({id:70,code:10,arg:19});
});
type Fixture=Awaited<ReturnType<typeof setup>>;

async function takeOver({host,h,now,board,ticks,indicator}:Fixture){
  const other=new TickBook({release:vi.fn(),end:vi.fn()});
  const send=vi.fn();
  const next=host.open({session:'second',pendantId:'b',n:2,kind:3,features:5,ticks:other,
    admitted:()=>true,send,repeat:vi.fn(),event:vi.fn()});
  next.path(1,true);
  for(let i=0;i<20;i++){
    for(const book of [ticks,other]) book.echo(1,book.tick(1,i,now())!,now());
    await h.run(50);
  }
  host.check();
  const cmd={...other.tick(1,20,now())!,cmdId:1,machine:42,grantGen:send.mock.calls.at(-1)![0].gen};
  expect(next.arm(cmd,1)?.result).toBe(5);
  host.report({seq:++board.report,vel:0,qr:32});
  expect(indicator).toHaveBeenLastCalledWith('second');
}

it.each(['never armed','disarmed','handed over'])('refuses a current Hold from a phone that %s',async state=>{
  const f=await setup(0,true,state!=='never armed');
  const {h,phone,ticks,now,send,event}=f;
  if(state!=='never armed') expect(f.arm?.result).toBe(1);
  if(state==='disarmed') phone.disarm(1);
  if(state==='handed over') await takeOver(f);
  expect(send.mock.calls.at(-1)![0].caps&16).toBe(16);
  const row={...ticks.tick(1,now(),now())!,id:2,gesture:8,machine:42,dir:1,feed:432000};
  const request=vi.spyOn(h.session,'request');
  phone.receive(row,1);
  expect(ticks.echo(1,row,now())).toMatchObject({current:true,age:0});
  expect(request).not.toHaveBeenCalled();
  expect(event).toHaveBeenCalledWith({id:70,code:10,arg:8});
  await h.run(100);
  expect(writes(h).join(' ')).not.toContain('G91 G1');
});

it('a fresh gesture cannot start with a young echo from the previous generation',async()=>{
  const {h,ticks,now,phone,press,arm}=await setup();
  expect(arm?.result).toBe(1);
  const row={...ticks.tick(1,now(),now())!,id:2,gesture:8,machine:42,dir:1,feed:432000};
  ticks.raise();
  const request=vi.spyOn(h.session,'request');
  phone.receive(row,1);
  expect(ticks.echo(1,row,now())).toMatchObject({current:false,age:0});
  expect(request).not.toHaveBeenCalled();
  await h.run(50);
  expect(writes(h).join(' ')).not.toContain('G91 G1');
  press(9);
  expect(request).toHaveBeenCalledWith(expect.objectContaining({intent:'jog'}));
});
it('the first press after a late worker timer never reaches the machine',async()=>{
  const {h,now,host,press,grant,arm}=await setup();
  expect(arm?.result).toBe(1);
  expect(grant.caps&16).toBe(16);
  const due=now()+20;
  await h.run(71);
  expect(host.check(due)).toBe(false);
  const request=vi.spyOn(h.session,'request');
  press();
  expect(request).not.toHaveBeenCalled();
  await h.run(100);
  expect(writes(h).join(' ')).not.toContain('G91 G1');
});
it('withholds Hold during an override write without losing the armed phone',async()=>{
  const {phone,host,h,send,press,indicator}=await setup();
  const snapshot=h.session.snapshot;
  const view=vi.spyOn(h.session,'snapshot','get').mockReturnValue({
    ...snapshot,overrides:{...snapshot.overrides!,busy:true},
  });
  host.check();
  expect(send.mock.calls.at(-1)![0].caps).toBe(7);
  expect(indicator).toHaveBeenCalledExactlyOnceWith('session');
  const request=vi.spyOn(h.session,'request');
  press();
  expect(request).not.toHaveBeenCalled();
  view.mockRestore();
  await h.run(50);
  host.check();
  press(2);
  expect(request).toHaveBeenCalledWith(expect.objectContaining({intent:'jog'}));
  phone.close();
});
it('withdraws Hold at M30 and restores it from the idle board without a second Arm',async()=>{
  const {h,phone,ticks,now,indicator,send,press}=await setup();
  await start(h,'G21 G90\nG1 X2 F600\nM30');
  // Keep link quality good, then step the simulator just to the M30 transition.
  for(let i=0;i<10;i++){
    const row=ticks.tick(1,i,now())!;
    phone.received();
    ticks.echo(1,row,now());
    await h.run(50);
  }
  expect(await runUntil(h,()=>h.session.snapshot.job?.phase==='done',1500,1)).toBe(true);
  const pending=send.mock.calls.at(-1)![0];
  expect(pending.caps).toBe(7);
  expect(h.session.snapshot.overrides?.standing.feed).toBeNull();
  const request=vi.spyOn(h.session,'request');
  press();
  expect(request).not.toHaveBeenCalled();
  await h.run(50);
  // Keep echoing through the post-job zero reads that precede the feed check.
  for(let i=10;i<40 && h.session.snapshot.overrides?.standing.feed!==100;i++){
    const row=ticks.tick(1,i,now())!;
    phone.received();
    ticks.echo(1,row,now());
    await h.run(50);
  }
  expect(h.session.snapshot.overrides?.standing.feed).toBe(100);
  await h.run(50);
  const ready=send.mock.calls.at(-1)![0];
  expect(ready.caps).toBe(23);
  expect(ready.gen).toBeGreaterThan(pending.gen);
  expect(indicator).toHaveBeenCalledExactlyOnceWith('session');
  press(2);
  expect(request).toHaveBeenCalledWith(expect.objectContaining({intent:'jog'}));
});
it('uses the confirmed post-M6 factor to check each new press at the grant boundary',async()=>{
  const {h,phone,ticks,now,host,send,indicator}=await setup();
  const {change,late,fresh}=feedAtToolChange();
  const request=vi.spyOn(h.session,'request');
  const snapshot=h.session.snapshot;
  const view=vi.spyOn(h.session,'snapshot','get');
  async function attempt(state:typeof change,gesture:number,feed:number){
    view.mockReturnValue({...snapshot,overrides:overrideView(state)});
    host.check();
    phone.receive({...ticks.tick(1,now(),now())!,id:2,machine:42,dir:1,gesture,feed},1);
    await h.run(50);
  }
  await attempt(change,1,432000);
  expect(send.mock.calls.at(-1)![0].caps).toBe(7);
  await attempt(late,2,432000);
  expect(send.mock.calls.at(-1)![0].caps).toBe(7);
  await attempt(fresh,3,289000);
  expect(send.mock.calls.at(-1)![0]).toMatchObject({caps:23,capX:432000});
  expect(request).not.toHaveBeenCalled();
  await attempt(fresh,4,288000);
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({intent:'jog',feed:288}));
  expect(indicator).toHaveBeenCalledExactlyOnceWith('session');
  view.mockRestore();
});

it.each([[450.08,7],[450.09,23]])('firmware %f publishes caps %i',async(fb,caps)=>{
  const {grant,arm,h,press}=await setup(0,true,true,fb);
  expect(grant.caps).toBe(caps);
  expect(arm?.result===1).toBe(caps===23);
  const request=vi.spyOn(h.session,'request');
  press();
  expect(request.mock.calls.length).toBe(caps===23?1:0);
});
