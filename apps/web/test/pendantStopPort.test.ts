import * as ticks from '../src/machine-worker/pendant/tickPort.ts';
import {PhoneWrites} from '../src/machine-worker/pendant/phoneWrites.ts';
import {droView,lagThresholds} from '@synthetos/machine';
import {reportSource} from '../src/pendant/report.ts';
import type {LiveView} from '../src/workspace/model.ts';
import {FakeChannel} from './tabStopChannel.ts';
import {parseStopRequest} from '../src/machine-worker/stopChannel.ts';
import {expect,it,vi} from 'vitest';
import {relayStops} from '../src/pendant-worker/relayStops.ts';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {MachineStopService} from '../src/machine-worker/stopService.ts';
import {coordinates,workerJobRun} from '../src/machine-worker/pendant/jobRun.ts';
import {runningBoard} from './qr/firstReport.ts';

const session='12'.repeat(16);
const PHONE_STOP=['stopJob',{origin:'phone'}];
const context={from:'phone',channel:'relay',axes:7,features:0} as const;
async function fixture(channel:FakeChannel|null=null,early=0){
  const h=await runningBoard();
  await h.run(500);
  const stops=new MachineStopService({session:h.session,instance:'local',channel,locks:null});
  const lock=stops.machine!;
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(lock));
  const machine=new DataView(hash).getUint32(0,true)||1;
  const receipts:unknown[]=[];
  const port={close(){},onmessage:null,postMessage(data:{bytes:Uint8Array}){
    receipts.push(...unpack({...context,from:'pc'},data.bytes)!);
  }} as unknown as MessagePort;
  const send=(data:unknown)=>port.onmessage!({data} as MessageEvent);
  const ready=stops.attachPhone(port);
  if(!early) await ready;
  send({kind:'open',session,pendantId:'ab'.repeat(8),n:1,clientKind:2,features:0,choices:1});
  const target=workerJobRun(h.session);
  expect(target).toBeGreaterThan(0);
  const original=h.session.stopWritten.bind(h.session);
  const written=vi.spyOn(h.session,'stopWritten');
  function ask(action:number,id=target,board=machine,opId=1){
    const bytes=pack(context,[{id:4,machine:board,opId,action,target:action===1?0:id}]);
    expect(bytes).toBeTruthy();
    send({kind:'records',session,channel:'relay',pathGen:1,bytes});
  }
  if(early) ask(early===1?1:4);
  return {h,ask,written,target,receipts,original};
}

it.each(['pause','wrong target','matching target'])('writes once through the machine session for %s',async mode=>{
  const {h,ask,written,target,receipts}=await fixture();
  const action=mode==='pause'?1:4;
  const end=mode==='matching target';
  const id=end?target:target===1?2:1;
  ask(action,id);
  ask(action,id);
  await h.run(2000);
  ask(action,id);
  expect(written.mock.calls).toEqual([end?PHONE_STOP:['feedhold']]);
  expect(h.session.snapshot.job?.phase).toBe(end?'stopped':'paused');
  const writes=h.transports[0]!.writes.map(bytes=>new TextDecoder().decode(bytes));
  expect(writes.filter(w=>w==='!')).toHaveLength(1);
  if(end) expect(writes.join('')).toContain('M5');
  expect(receipts).toContainEqual(expect.objectContaining({phase:1}));
  expect(receipts).toContainEqual(expect.objectContaining({phase:2}));
  expect(receipts.at(-1)).toMatchObject({id:66,opId:1,phase:3,applied:mode==='wrong target'?2:1});
});

it('refuses a different machine without a write',async()=>{
  const {ask,written,receipts}=await fixture();
  ask(4,1,7);
  expect(written).not.toHaveBeenCalled();
  expect(receipts.at(-1)).toMatchObject({phase:4});
});
it('passes only confirmed relay stops and reports a vanished port',async()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  const messages:unknown[]=[];
  const port={postMessage(data:unknown){messages.push(data);}} as unknown as MessagePort;
  const route=relayStops(port);
  const send=vi.fn(async()=>{});
  const open={session,pendantId:'ab'.repeat(8),clientKind:2,n:2};
  const link=route.open(open,send,vi.fn());
  const pause={id:4,machine:7,opId:1,action:1,target:0};
  try{
    link.request({id:16});
    expect(messages).toEqual([{...open,kind:'open',features:0,choices:0}]);
    link.request(pause);
    expect(messages).toHaveLength(2);
    const bytes=pack({...context,from:'pc'},[{id:66,opId:1,phase:1,applied:0}]);
    port.onmessage!({data:{kind:'send',class:'stop',session,channel:'relay',bytes}} as MessageEvent);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({phase:1}));
    await vi.advanceTimersByTimeAsync(300);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({phase:4,opId:1}));
    link.close();
    link.request(pause);
    expect(messages).toHaveLength(3);
  }finally{vi.useRealTimers();}
});
it('changes revision on every coordinate change even between reports',async()=>{
  const {h}=await fixture();
  const current=coordinates();
  const s=h.session.snapshot;
  const start=current(s);
  expect(current(s)).toBe(start);
  const frame={...s,live:{...s.live,coor:6,home:0}};
  expect(current(frame)).toBe((start+1)>>>0);
  expect(current({...frame,values:{}})).toBe((start+2)>>>0);
  expect(current({...frame,values:{},motion:{op:'home',phase:'busy',held:false,hold:false,stopping:false}}))
    .toBe((start+3)>>>0);
  expect(current({...frame,epoch:s.epoch+1})).toBe((start+4)>>>0);
});
it.each(['channel','port'])('a late copy after resume cannot pause again, %s first',async first=>{
  const channel=new FakeChannel({channels:[]});
  const {h,written,ask}=await fixture(channel);
  const pause={v:1,kind:'stop-request',action:'pause',id:'p.'+session.slice(0,16)+'.1'};
  const another=new FakeChannel({channels:[]});
  const other=await fixture(another);
  const second=vi.fn();
  const bus={postMessage:second};
  const port={postMessage:vi.fn()} as unknown as MessagePort;
  const route=relayStops(port,bus);
  const peer=route.open({session,pendantId:'ab'.repeat(8),clientKind:2,n:1},async()=>{},vi.fn());
  const request={id:4,opId:1,machine:7,action:1,target:0};
  const broadcast=()=>{
    peer.request(request);
    peer.request(request);
    peer.request({...request,opId:2,action:4,target:1});
    expect(second.mock.calls).toEqual([[pause]]);
    expect(parseStopRequest(second.mock.calls[0]![0])).toEqual(pause);
    channel.deliver(pause);
    another.deliver(pause);
  };
  if(first==='channel') broadcast(); else ask(1);
  await h.run(1000);
  expect(h.session.snapshot.job?.phase).toBe('paused');
  expect(h.session.request({intent:'resume'}).allowed).toBe(true);
  await h.run(100);
  if(first==='channel') ask(1); else broadcast();
  await h.run(100);
  expect(written.mock.calls).toEqual([['feedhold']]);
  expect(h.session.snapshot.job?.phase).toBe('running');
  expect(other.written.mock.calls).toEqual([['feedhold']]);
  peer.close();
});
it('a terminal receipt cannot regress when an earlier reply arrives late',()=>{
  const port={postMessage:vi.fn()} as unknown as MessagePort;
  const send=vi.fn(async()=>{});
  const link=relayStops(port).open({session,pendantId:'ab'.repeat(8),clientKind:2,n:1},send,vi.fn());
  link.request({id:4,machine:7,opId:1,action:1,target:0});
  for(const phase of [3,2,1]){
    const bytes=pack({...context,from:'pc'},[{id:66,opId:1,phase,applied:phase===1?0:1}]);
    port.onmessage!({data:{kind:'send',class:'stop',session,channel:'relay',bytes}} as MessageEvent);
  }
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({phase:3}));
  link.close();
});

it('uses the same worker run for Status, Stop job and JobEnded',async()=>{
  const {h,ask,target}=await fixture();
  const read=reportSource(id=>id);
  function sample(){
    const snapshot=h.session.snapshot,now=h.clock.now();
    const view={
      message:{snapshot,observer:false,jobRun:workerJobRun(h.session),
        lag:lagThresholds(snapshot),dro:droView(snapshot,now)},
      readout:{settings:{xam:1,yam:1,zam:1},phase:{kind:'match'}},now,receivedAt:now,staleSince:null,
    } as unknown as LiveView;
    return read(view,'Mill',snapshot.identity!.id!,now);
  }
  await h.run(1500);
  const run=(await sample())!.status.jobRun;
  expect(run).toBe(target);
  ask(4,run);
  await h.run(2000);
  expect(h.session.snapshot.job?.phase).toBe('stopped');
  expect((await sample())!.ended).toEqual({jobRun:run,arg:2});
});

it.each([1,4])('shares 1000 phone stops (%s) with a page Stop job between them',async action=>{
  const channel=new FakeChannel({channels:[]});
  const {h,ask,written,receipts}=await fixture(channel);
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  try{
    for(let i=1;i<=1000;i++){
      if(i===501) channel.deliver({v:1,kind:'stop-request',id:'page',action:'stopJob'});
      if(action===1 && i%2===0) channel.deliver({v:1,kind:'stop-request',id:'p.'+session.slice(0,16)+'.'+i,action:'pause'});
      ask(action,undefined,undefined,i);
    }
    expect(written.mock.calls.length).toBe(2);
    expect(written.mock.calls).toEqual([action===1?['feedhold']:PHONE_STOP,['stopJob',undefined]]);
    await h.run(2000);
    expect(h.session.snapshot.job?.phase).toBe('stopped');
    expect(receipts.filter(row=>(row as {phase:number}).phase===2)).toHaveLength(1000);
  }finally{vi.useRealTimers();}
});

it('schedules a fresh Pause at 100 ms even with a hold still reported',async()=>{
  const {h,ask,written,receipts}=await fixture();
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  try{
    ask(1);
    await h.run(1000);
    expect(h.session.snapshot.job?.phase).toBe('paused');
    for(const i of [2,3]) ask(1,undefined,undefined,i);
    await vi.advanceTimersByTimeAsync(99);
    expect(written).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(written).toHaveBeenCalledTimes(2);
    await h.run(500);
    for(const opId of [2,3]) expect(receipts).toContainEqual(expect.objectContaining({opId,phase:2}));
  }finally{vi.useRealTimers();}
});
it('posts only increasing Pause ids across tabs but all copies on the port',()=>{
  const postMessage=vi.fn(),broadcast=vi.fn();
  const route=relayStops({postMessage} as unknown as MessagePort,{postMessage:broadcast});
  const peer=route.open({session,pendantId:'ab'.repeat(8),clientKind:2,n:1},async()=>{},vi.fn());
  try{
    for(const opId of [3,2,3,4]) peer.request({id:4,opId,action:1,machine:7,target:0});
    expect(broadcast.mock.calls.map(([row])=>row.id)).toEqual([3,4].map(n=>'p.'+session.slice(0,16)+'.'+n));
    expect(postMessage.mock.calls.filter(([row])=>row.kind==='records')).toHaveLength(4);
  }finally{peer.close();}
});
it('never forwards a delayed Pause into another connection',async()=>{
  const {h,written}=await fixture();
  const device={...h.session,snapshot:h.session.snapshot,subscribe:vi.fn(),stopWritten:written};
  written.mockResolvedValue(true);
  const writes=new PhoneWrites(device);
  vi.useFakeTimers();
  try{
    await writes.write(session,'feedhold');
    const pending=writes.write(session,'feedhold');
    device.snapshot={...device.snapshot,epoch:device.snapshot.epoch+1};
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toBe(false);
    expect(written).toHaveBeenCalledTimes(1);
  }finally{vi.useRealTimers();}
});
it.each([1,4])('holds immediately during machine identification, action %i',async action=>{
  const {h,ask,written,receipts}=await fixture(null,action);
  expect(written.mock.calls).toEqual([['feedhold']]);
  await h.run(1000);
  ask(action);
  expect(written).toHaveBeenCalledOnce();
  expect(receipts.at(-1)).toMatchObject({phase:3,applied:action===1?1:2});
});

it.each(['early','late','after'])('recovers the timed-out channel receipt on the port (%s)',async mode=>{
  const channel=new FakeChannel({channels:[]});
  const {h,ask,written,receipts,original}=await fixture(channel);
  let complete!:()=>void;
  const delay=new Promise<void>(resolve=>{complete=resolve;});
  written.mockImplementationOnce(async intent=>{
    const result=await original(intent);
    await delay;
    return result;
  });
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  try{
    channel.deliver({v:1,kind:'stop-request',id:'p.'+session.slice(0,16)+'.1',action:'pause'});
    if(mode==='early') ask(1);
    await vi.advanceTimersByTimeAsync(201);
    if(mode==='late') ask(1);
    await h.run(1000);
    if(mode!=='after') expect(receipts.at(-1)).toMatchObject({phase:4});
    complete();
    await h.run(100);
    if(mode==='after') ask(1);
    await h.run(100);
    expect(written).toHaveBeenCalledOnce();
    expect(receipts).toContainEqual(expect.objectContaining({phase:2}));
    expect(receipts.at(-1)).toMatchObject({phase:3});
  }finally{vi.useRealTimers();}
});
it.each([false,true])('spaces Stop job even with separate fast completions, active=%s',async active=>{
  const {h,written}=await fixture();
  const device={snapshot:{...h.session.snapshot},subscribe:vi.fn(),stopWritten:written};
  if(!active) device.snapshot.job=null;
  const writes=new PhoneWrites(device);
  written.mockResolvedValue(true);
  vi.useFakeTimers();
  try{
    const replies=[];
    for(let i=0;i<200;i++){
      replies.push(writes.write(session,'stopJob'));
      if(i===0) expect(written).toHaveBeenCalledWith(...PHONE_STOP);
      await vi.advanceTimersByTimeAsync(5);
    }
    expect(written).toHaveBeenCalledTimes(11);
    expect(await Promise.all(replies)).toEqual(Array(200).fill(true));
  }finally{vi.useRealTimers();}
});
it('never delays a new target or ends it on behalf of a queued old stop',async()=>{
  const {h,written}=await fixture();
  const device={snapshot:{...h.session.snapshot},subscribe:vi.fn(),stopWritten:written};
  const writes=new PhoneWrites(device);
  written.mockResolvedValue(true);
  vi.useFakeTimers();
  try{
    await writes.write(session,'stopJob');
    const old=writes.write(session,'stopJob');
    device.snapshot.job={...device.snapshot.job!,startedAt:98765};
    await writes.write(session,'stopJob');
    expect(written.mock.calls).toEqual([PHONE_STOP,PHONE_STOP]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await old).toBe(false);
    expect(written).toHaveBeenCalledTimes(2);
  }finally{vi.useRealTimers();}
});
it.each(['done','stopped','failed'] as const)('answers AlreadyOver if the run becomes %s during the repeat delay',async phase=>{
  const {h,written}=await fixture();
  const device={snapshot:{...h.session.snapshot},subscribe:vi.fn(),stopWritten:written};
  const writes=new PhoneWrites(device);
  written.mockResolvedValue(true);
  vi.useFakeTimers();
  try{
    expect(await writes.write(session,'stopJob')).toBe(true);
    const again=writes.write(session,'stopJob');
    device.snapshot.job={...device.snapshot.job!,phase};
    await vi.advanceTimersByTimeAsync(100);
    expect(await again).toBe('not-needed');
    expect(written).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();}
});
it('refuses a delayed repeat across reconnect even when the new epoch has no job',async()=>{
  const {h,written}=await fixture();
  const device={snapshot:{...h.session.snapshot},subscribe:vi.fn(),stopWritten:written};
  const writes=new PhoneWrites(device);
  written.mockResolvedValue(true);
  vi.useFakeTimers();
  try{
    expect(await writes.write(session,'stopJob')).toBe(true);
    const again=writes.write(session,'stopJob');
    await vi.advanceTimersByTimeAsync(50);
    device.snapshot={...device.snapshot,epoch:device.snapshot.epoch+1,job:null};
    await vi.advanceTimersByTimeAsync(50);
    expect(await again).toBe(false);
    expect(written).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();}
});
it.each([1,4])('dispatches stop action %i before processing a faulty clock event',async action=>{
  const make=vi.spyOn(ticks,'tickPort');
  try{
    const {ask,written}=await fixture();
    const port=make.mock.results[0]!.value as ReturnType<typeof ticks.tickPort>;
    vi.spyOn(port,'receive').mockImplementationOnce(()=>{throw Error('tick fault');});
    expect(()=>ask(action)).toThrow('tick fault');
    expect(written.mock.calls).toEqual([action===1?['feedhold']:PHONE_STOP]);
  }finally{make.mockRestore();}
});
it.each([1,4])('keeps working stop action %i when the tick service cannot start',async action=>{
  const make=vi.spyOn(ticks,'tickPort').mockImplementationOnce(()=>{throw Error('tick startup');});
  try{
    const {h,ask,receipts}=await fixture();
    ask(action);
    await h.run(2000);
    expect(h.session.snapshot.job?.phase).toBe(action===1?'paused':'stopped');
    expect(receipts).toContainEqual(expect.objectContaining({opId:1,phase:3}));
  }finally{make.mockRestore();}
});
