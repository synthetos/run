import {FakeChannel} from './tabStopChannel.ts';
import {parseStopRequest} from '../src/machine-worker/stopChannel.ts';
import {expect,it,vi} from 'vitest';
import {relayStops} from '../src/pendant-worker/relayStops.ts';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {MachineStopService} from '../src/machine-worker/stopService.ts';
import {coordinates,workerJobRun} from '../src/machine-worker/pendant/jobRun.ts';
import {runningBoard} from './qr/firstReport.ts';

const session='12'.repeat(16);
const context={from:'phone',channel:'relay',axes:7,features:0} as const;
async function fixture(channel:FakeChannel|null=null){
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
  await stops.attachPhone(port);
  send({kind:'open',session,pendantId:'ab'.repeat(8),n:1,clientKind:2,features:0,choices:1});
  const target=workerJobRun(h.session);
  expect(target).toBeGreaterThan(0);
  const written=vi.spyOn(h.session,'stopWritten');
  function ask(action:number,id=target,board=machine){
    const bytes=pack(context,[{id:4,machine:board,opId:1,action,target:action===1?0:id}]);
    expect(bytes).toBeTruthy();
    send({kind:'records',session,channel:'relay',pathGen:1,bytes});
  }
  return {h,ask,written,target,receipts};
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
  expect(written.mock.calls).toEqual([[end?'stopJob':'feedhold']]);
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
  vi.useFakeTimers();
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
