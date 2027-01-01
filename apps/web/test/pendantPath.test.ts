import {it,vi,expect,afterEach} from 'vitest';
import {directPath} from '../src/pendant-worker/directPath.ts';

function setup(){
  vi.useFakeTimers();
  const ports:MessagePort[]=[];
  const page=()=>{
    const port={close:vi.fn(),postMessage:vi.fn()} as unknown as MessagePort;
    ports.push(port);
    return port;
  };
  const state=vi.fn(),failed=vi.fn(),input=vi.fn(),signal=vi.fn(async()=>{});
  const path=directPath(page,{state,failed,input,signal});
  function ready(bad?:string,options:RTCDataChannelInit={},confirmed=true){
    const port=ports.at(-1)!;
    const channels=['rt','cmd','bulk'].map(label=>({
      label,ordered:label!=='rt',maxRetransmits:label==='rt'?0:null,maxPacketLifeTime:null,...(label===bad?options:{}),readyState:'open',close:vi.fn(),send:vi.fn(),onclose:vi.fn(),onmessage:vi.fn(),
    }));
    port.onmessage!({data:{channels}} as MessageEvent);
    port.onmessage!({data:{offer:'v=0\r\n'}} as MessageEvent);
    if(confirmed) port.onmessage!({data:{pairOk:true}} as MessageEvent);
    return channels;
  }
  return {ports,path,state,failed,input,signal,ready};
}
afterEach(()=>vi.useRealTimers());
it('requires all channels and a current Keep(0) tick; relay loss then needs no new offer',async()=>{
  const {path,state,ready,failed,ports}=setup();
  const channels=ready();
  await vi.advanceTimersByTimeAsync(0);
  expect(state).toHaveBeenCalledWith(1,true,true);
  expect(path.up()).toBe(false);
  const bytes=new Uint8Array(64);
  expect(path.tick(1,4,bytes)).toBe(false);
  path.keep(1,4,0);
  expect(path.tick(3,4,bytes)).toBe(false);
  expect(path.tick(1,5,bytes)).toBe(false);
  expect(path.tick(1,4,bytes)).toBe(true);
  expect(channels[0]!.send).toHaveBeenCalledWith(bytes);
  expect(path.up()).toBe(true);
  expect(path.relayLost()).toBe(true);
  expect(state).toHaveBeenCalledWith(1,true,false);
  channels[2]!.onclose();
  expect(failed).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(30000);
  expect(ports).toHaveLength(1);
});
it('tears down on a third-channel failure, ignores old callbacks, retries after 30 s',async()=>{
  const {path,state,ready,input,ports}=setup();
  const channels=ready();
  const stale=channels[0]!.onmessage;
  channels[2]!.onclose();
  for(const c of channels) expect(c.close).toHaveBeenCalledOnce();
  expect(state).toHaveBeenCalledWith(2,false,true);
  await vi.advanceTimersByTimeAsync(29999);
  expect(ports).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  ready();
  stale({data:new ArrayBuffer(64)});
  expect(input).toHaveBeenCalledWith('rt',1,expect.any(Uint8Array));
  expect(state).toHaveBeenLastCalledWith(3,true,true);
  path.close();
});
it('expires an unanswered offer and handles an early End and a network change',async()=>{
  const {path,ready,state,ports}=setup();
  ready();
  await vi.advanceTimersByTimeAsync(4999);
  expect(state).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(state).toHaveBeenLastCalledWith(2,false,true);
  path.network();
  expect(ports).toHaveLength(2);
  ready();
  path.answer({negotiation:2,kind:4,part:0,parts:1,text:''});
  expect(state).toHaveBeenLastCalledWith(4,false,true);
  path.close();
});
it('refuses a first Tick when the deadline passed before the timer ran',async()=>{
  const {path,ready,state}=setup();
  ready();
  await vi.advanceTimersByTimeAsync(0);
  path.keep(1,9,0);
  vi.spyOn(performance,'now').mockReturnValue(5001);
  try{
    expect(path.tick(1,9,new Uint8Array(64))).toBe(false);
    expect(path.up()).toBe(false);
    expect(state).toHaveBeenLastCalledWith(2,false,true);
  }finally{vi.restoreAllMocks();path.close();}
});
it('allows just one early retry after loss until a working direct path is restored',async()=>{
  const {path,ready,ports}=setup();
  const channels=ready();
  channels[0]!.onclose();
  await vi.advanceTimersByTimeAsync(4999);
  path.relayActivity();
  expect(ports).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  path.relayActivity();
  expect(ports).toHaveLength(2);
  const next=ready();
  path.relayActivity();
  next[1]!.onclose();
  path.relayActivity();
  expect(ports).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(5000);
  path.relayActivity();
  expect(ports).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(25000);
  expect(ports).toHaveLength(3);
  const live=ready();
  path.keep(5,11,0);
  expect(path.tick(5,11,new Uint8Array(64))).toBe(true);
  live[0]!.onclose();
  await vi.advanceTimersByTimeAsync(5000);
  path.relayActivity();
  expect(ports).toHaveLength(4);
  path.close();
});
it('retries a failed connection once immediately after DirectUp',()=>{
  const {path,ready,ports}=setup();
  ready();
  path.keep(1,7,0);
  expect(path.tick(1,7,new Uint8Array(64))).toBe(true);
  ports[0]!.onmessage!({data:{failed:true}} as MessageEvent);
  expect(ports).toHaveLength(2);
  ports[1]!.onmessage!({data:{failed:true}} as MessageEvent);
  expect(ports).toHaveLength(2);
  path.close();
});
it.each([
  ['rt',{ordered:true}],['rt',{maxRetransmits:1}],['rt',{maxPacketLifeTime:1}],
  ['cmd',{ordered:false}],['cmd',{maxRetransmits:0}],['bulk',{maxPacketLifeTime:5}],
] as const)('checks transferred channel options on %s', (label,options)=>{
  const {ready,state,path}=setup();
  const channels=ready(label,options);
  expect(state).not.toHaveBeenCalledWith(1,true,true);
  for(const c of channels) expect(c.close).toHaveBeenCalled();
  path.close();
});
it('holds DirectUp until pair confirmation and withdraws it on reselection',()=>{
  const {path,ready,ports,state}=setup();
  ready(undefined,{},false);
  const pair=(pairOk:boolean)=>ports[0]!.onmessage!({data:{pairOk}} as MessageEvent);
  const tick=()=>path.tick(1,8,new Uint8Array(64));
  path.keep(1,8,0);
  expect(tick()).toBe(false);
  expect(path.up()).toBe(false);
  pair(true);
  expect(tick()).toBe(true);
  pair(false);
  expect(state).toHaveBeenLastCalledWith(2,false,true);
  expect(ports).toHaveLength(2);
  expect(path.generation()).toBe(3);
  expect(path.current(1)).toBe(false);
  pair(true);
  pair(false);
  expect(ports).toHaveLength(2);
  expect(path.up()).toBe(false);
  expect(tick()).toBe(false);
  path.close();
});
it('a reselection after every Up cannot start an immediate retry loop',async()=>{
  const {path,ready,ports}=setup();
  for(const gen of [1,3]){
    ready();
    path.keep(gen,7,0);
    expect(path.tick(gen,7,new Uint8Array(64))).toBe(true);
    ports.at(-1)!.onmessage!({data:{pairOk:false}} as MessageEvent);
    expect(path.up()).toBe(false);
    expect(ports).toHaveLength(2);
  }
  await vi.advanceTimersByTimeAsync(29999);
  expect(ports).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(ports).toHaveLength(3);
  path.close();
});
