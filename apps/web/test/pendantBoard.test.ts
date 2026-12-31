import {stopPort} from '../src/machine-worker/pendant/stops.ts';
import {PhoneWrites} from '../src/machine-worker/pendant/phoneWrites.ts';
import {StopHistory} from '../src/machine-worker/stopHistory.ts';
import {pack,unpack,type Context} from '../../../packages/pendant-wire/src/packing.ts';
import {expect,it,vi} from 'vitest';
import {harness} from '../../../packages/machine/test/sessionHarness.ts';
import {JOBS_RELEASE_NO_FI} from '../../../packages/machine/test/jobHarness.ts';
import {PORT} from '../../../packages/machine/test/simTransport.ts';
import type {LockManagerLike} from '../src/machine-worker/stopChannel.ts';
import {machineLockName} from '../src/machine-worker/stopChannel.ts';
import {TickBook} from '../src/machine-worker/pendant/ticks.ts';
import {PHONE_CONTROL} from '../src/machine-worker/pendant/controlSwitch.ts';
import {controlBoard,phoneBoardState} from '../src/machine-worker/pendant/controlBoard.ts';

async function device(id='SIM-A'){
  const fb=450.09;
  const h=harness('en',{device:{id,start:'ready',rxm:0,build:{fb,fv:0.97,hv:8,layout:10003}},
    session:{release:JOBS_RELEASE_NO_FI,manifest:{environment:'staging',builds:[
      {channel:'bench',dialect:'tinyg-en',fb,fbs:null,commit:'e'.repeat(40),note:'test'},
    ]}}});
  for(const key of ['xjm','yjm','zjm']) h.device.settings.setRam(key,20);
  void h.session.connect(PORT);
  await h.run(3500);
  return h;
}
function exclusive():LockManagerLike{
  const queues=new Map<string,Promise<void>>();
  return {query:async()=>({}),request(name,options,callback){
    const queue=(queues.get(name)??Promise.resolve()).then(async()=>{if(!options.signal?.aborted) await callback({});});
    queues.set(name,queue);
    return queue;
  }};
}
it('keeps the live installation off',()=>expect(PHONE_CONTROL).toBe(false));
it('only the first eligible machine hosts, even with a second tab on another board',async()=>{
  const a=await device(),b=await device('SIM-B');
  const locks=exclusive();
  function install(h:typeof a,machine:number){
    const name=machineLockName(h.session.state.identity!.id,'test');
    const options={locks,lock:()=>({kind:'held' as const,name}),machine:()=>machine,
      now:()=>h.clock.now(),wall:()=>h.clock.now(),indicator:vi.fn(),result:vi.fn()};
    return controlBoard(h.session,options);
  }
  const first=install(a,1),second=install(b,2);
  await a.run(100);
  expect(first.host).toBeDefined();
  expect(second.host).toBeUndefined();
  first.dispose();
  await b.run(100);
  expect(first.host).toBeUndefined();
  expect(second.host).toBeDefined();
  second.dispose();
});
it('accepts the EN board at rest, never a stale, unknown or orphaned position',async()=>{
  const h=await device();
  expect(h.session.read(['x','y','z']).allowed).toBe(true);
  await h.run(100);
  const s=h.session.state;
  expect(phoneBoardState(s)).toEqual({axes:7,safe:true});
  for(const flag of ['STALE','UNKNOWN','ORPHANED_MOTION'] as const)
    expect(phoneBoardState({...s,overlays:[flag]}).safe).toBe(false);
  expect(phoneBoardState({...s,live:{...s.live,pos:{}}}).safe).toBe(false);
});

async function active(){
  const h=await device();
  const name=machineLockName('SIM-A','test');
  const indicator=vi.fn(),result=vi.fn(),now=()=>h.clock.now();
  let held=true;
  const board=controlBoard(h.session,{locks:exclusive(),machine:()=>42,indicator,result,now,wall:now,
    lock:()=>held?{kind:'held',name}:{kind:'contended',name}});
  await h.run(200);
  const host=board.host!;
  function peer(session:string){
    const send=vi.fn(),ticks=new TickBook({release:vi.fn(),end:vi.fn()});
    const phone=host.open({session,pendantId:session,kind:2,features:5,n:1,admitted:()=>true,
      send,ticks,repeat:vi.fn(),event:vi.fn()});
    phone.path(1,true);
    const tick=()=>ticks.tick(1,now(),now())!;
    return {phone,send,echo:()=>ticks.echo(1,tick(),now()),
      arm:()=>phone.arm({...tick(),cmdId:1,machine:42,grantGen:send.mock.calls.at(-1)![0].gen},1),
      press:()=>phone.receive({...tick(),id:2,machine:42,gesture:1,dir:1,feed:432000},1)};
  }
  const a=peer('A'),b=peer('B');
  for(let i=0;i<20;i++){a.echo();b.echo();await h.run(50);}
  board.sync();
  expect(a.arm()?.result).toBe(1);
  return {h,a,b,board,indicator,result,lose(){held=false;board.sync();}};
}

it('requires fresh velocity and planner replies before the new owner appears',async()=>{
  const {h,b,board,indicator,result}=await active();
  const read=vi.spyOn(h.session,'read');
  expect(b.arm()?.result).toBe(5);
  board.sync();
  expect(indicator.mock.calls).toEqual([['A'],[null]]);
  await h.run(7);
  expect(read).toHaveBeenCalledWith(['vel','qr']);
  expect(indicator).toHaveBeenLastCalledWith(null);
  await h.run(50);
  expect(indicator).toHaveBeenLastCalledWith('B');
  expect(result).toHaveBeenLastCalledWith('B',expect.objectContaining({result:1}));
  board.dispose();
});
it.each(['lock','freeze','resume','discarded','late'] as const)('retires control on %s',async cause=>{
  const {board,h,indicator,lose}=await active();
  if(cause==='lock') lose();
  else if(cause==='late') board.sync(h.clock.now()-51);
  else board.lapse(cause);
  expect(indicator).toHaveBeenLastCalledWith(null);
  if(cause==='lock') expect(board.host).toBeUndefined();
  board.dispose();
});

it('ends A’s actual jog before asking for the later rest witness for B',async()=>{
  const {h,a,b,board,indicator}=await active();
  await h.run(50);
  a.press();
  await h.run(75);
  expect(h.session.state.motion?.jog?.sent).toBeGreaterThan(0);
  const read=vi.spyOn(h.session,'read');
  b.echo();
  await h.run(45);
  expect(b.arm()?.result).toBe(5);
  expect(read).not.toHaveBeenCalled();
  expect(indicator).toHaveBeenLastCalledWith(null);
  for(let i=0;i<40 && indicator.mock.calls.at(-1)?.[0]!=='B';i++){
    board.sync();
    await h.run(40);
    b.echo();
    b.phone.received();
  }
  expect(h.session.state.motion).toBeNull();
  expect(read).toHaveBeenCalledWith(['vel','qr']);
  expect(indicator).toHaveBeenLastCalledWith('B');
  board.dispose();
});

async function wired(){
  const h=await device(),now=()=>h.clock.now();
  const name=machineLockName('SIM-A','test');
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(name));
  const machine=new DataView(hash).getUint32(0,true)||1;
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  vi.spyOn(performance,'now').mockImplementation(now);
  vi.spyOn(Date,'now').mockImplementation(now);
  const output=vi.fn();
  const port={postMessage:output,close(){}} as unknown as MessagePort;
  const indicator=vi.fn();
  const gate=stopPort(port,{session:h.session,history:new StopHistory(),lock:()=>name,writes:new PhoneWrites(h.session)},
    {device:h.session,options:{now,wall:now,indicator,result:vi.fn(),locks:exclusive(),lock:()=>({kind:'held',name})}});
  await gate.sync();
  await h.run(250);
  function open(key:string){
    const session=key.repeat(32);
    const send=(data:object)=>port.onmessage!({data:{session,...data}} as MessageEvent);
    send({kind:'open',features:5,clientKind:2,n:1,choices:0,pendantId:key.repeat(16)});
    send({kind:'path',pathGen:1,direct:true,relay:true});
    const context={features:5,axes:7};
    function frame(channel:Context['channel'],row:object){
      const bytes=pack({...context,from:'phone',channel},[row]);
      expect(bytes).toBeTruthy();
      send({kind:'records',channel,pathGen:1,bytes});
    }
    function last(id:number){
      return output.mock.calls.flatMap(([data])=>data.session===session && data.bytes?
        unpack({...context,from:'pc',channel:data.channel},data.bytes)??[]:[]).reverse().find(r=>r.id===id);
    }
    function echo(){
      const tick=last(64);
      return {challenge:tick?.['challenge']??[0,0],tickSeq:tick?.['tickSeq']??0};
    }
    let probe=0;
    const keep=()=>frame('rt',{id:1,probe:++probe,...echo()});
    const arm=(cmdId=1)=>frame('cmd',{id:16,cmdId,machine,grantGen:last(68)?.['gen'],...echo()});
    const hold=()=>frame('rt',{id:2,machine,gesture:1,dir:1,feed:432000,probe:++probe,...echo()});
    return {session,send,frame,last,keep,arm,hold,freeze:()=>port.onmessage!({data:{kind:'page',event:'freeze'}} as MessageEvent)};
  }
  return {open,h,machine,indicator,dispose(){gate.dispose();vi.restoreAllMocks();vi.useRealTimers();}};
}

it('requires admission, uses the published grant, answers Arm and releases only the named gesture',async()=>{
  const {open,h,machine,indicator,dispose}=await wired();
  try{
    const a=open('a');
    for(let i=0;i<23;i++){a.keep();await h.run(50);}
    expect(a.last(68)).toMatchObject({caps:7});
    a.send({kind:'admission',pathGen:1,allowed:true});
    a.keep();
    expect(a.last(68)).toMatchObject({caps:23});
    a.arm();
    expect(a.last(67)).toMatchObject({cmdId:1,result:1});
    expect(indicator).toHaveBeenLastCalledWith(a.session);
    await h.run(50);
    a.keep();
    a.hold();
    await h.run(75);
    expect(h.session.state.motion?.jog?.sent).toBeGreaterThan(0);
    a.frame('relay',{id:4,opId:1,machine,action:3,target:1});
    await h.run(50);
    expect(a.last(66)).toMatchObject({opId:1,phase:expect.toBeOneOf([2,3])});
    expect(h.session.state.motion?.phase).not.toBe('feed');
    a.send({kind:'admission',pathGen:1,allowed:false});
    expect(indicator).toHaveBeenLastCalledWith(null);
    expect(a.last(68)).toMatchObject({caps:7});
  }finally{dispose();}
});

it('hands over through Pending, reports the terminal receipt, and rejects relay Arm',async()=>{
  const {open,h,machine,indicator,dispose}=await wired();
  try{
    const a=open('a'),b=open('b');
    for(const c of [a,b]) c.send({kind:'admission',pathGen:1,allowed:true});
    for(let i=0;i<23;i++){a.keep();b.keep();await h.run(50);}
    b.frame('relay',{id:16,machine,grantGen:b.last(68)?.['gen'],cmdId:1,
      tickSeq:b.last(64)?.['tickSeq'],challenge:b.last(64)?.['challenge']});
    expect(indicator).not.toHaveBeenCalled();
    a.keep();b.keep();
    a.arm();
    expect([a.last(68),a.last(67)]).toMatchObject([{caps:23},{result:1,reason:0}]);
    b.arm();
    expect(indicator.mock.calls).toEqual([[a.session],[null]]);
    expect(b.last(67)).toMatchObject({cmdId:1,result:5});
    await h.run(75);
    expect(b.last(67)).toMatchObject({cmdId:1,result:1});
    expect(indicator).toHaveBeenLastCalledWith(b.session);
    b.frame('relay',{id:17,armId:1,reason:1});
    expect(indicator).toHaveBeenLastCalledWith(null);
    b.frame('cmd',{id:6,cmdId:1});
    expect(b.last(67)).toMatchObject({cmdId:1,result:1});
    expect(indicator).toHaveBeenLastCalledWith(null);
  }finally{dispose();}
});

it.each(['path','freeze','revoke'] as const)('ends a moving gesture on %s even if frames continue',async cause=>{
  const {open,h,indicator,dispose}=await wired();
  try{
    const a=open('a');
    a.send({kind:'admission',pathGen:1,allowed:true});
    for(let i=0;i<23;i++){a.keep();await h.run(50);}
    a.arm();
    expect(a.last(67)).toMatchObject({result:1});
    a.keep();
    a.hold();
    await h.run(75);
    expect(h.session.state.motion?.jog?.sent).toBeGreaterThan(0);
    if(cause==='path') a.send({kind:'path',pathGen:2,direct:false,relay:true});
    else if(cause==='freeze') a.freeze();
    else a.send({kind:'admission',pathGen:1,allowed:false});
    expect(indicator).toHaveBeenLastCalledWith(null);
    a.send({kind:'received'});
    a.hold();
    expect(h.session.state.motion?.phase).not.toBe('feed');
  }finally{dispose();}
});
