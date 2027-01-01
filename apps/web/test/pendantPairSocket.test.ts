import {afterEach,expect,it,vi} from 'vitest';
import {CodeExpired,open,scannedTwice} from '../src/cloud/pendantV2/pairSocket.ts';
import {confirm} from '../src/pendant-worker/pairAndroid.ts';
import type {PairBook} from '../src/cloud/pendantV2/pairBook.ts';

class Socket {
  static latest:Socket;
  protocol='run-pendant.v2';
  close=vi.fn();
  send=vi.fn();
  onopen?:()=>void;
  onclose?:(evt:{code:number})=>void;
  onmessage?:(evt:{data:unknown})=>void;
  constructor(){Socket.latest=this;}
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it('keeps a confirmed pairing when the phone closes during durable storage',async()=>{
  const {room,ws,controller,show}=trial();
  ws.onmessage!({data:'peer-joined'});
  const abort=vi.fn();
  const saved={id:'one',state:'confirmed'};
  const book={
    pair:async()=>({id:'one'}),abort,
    confirm:async()=>{room.close();await Promise.resolve();return saved;},
  } as unknown as PairBook;
  const pair={
    kind:3 as const,code:'123456',pub:new Uint8Array(65),h:new Uint8Array(32),
    read:async(id:number)=>({id,answer:1,ok:1}),
    send:async()=>{room.signal.throwIfAborted();},
  };
  const ui={origin:'https://run.example',name:'test',pcName:'PC',signal:controller.signal,show,compare:async()=>true};
  await expect(confirm(room,ui,pair,book)).resolves.toEqual(saved);
  expect(abort).not.toHaveBeenCalled();
});

it.each([2,3] as const)('binds comparison and storage to kind %i and cancels before confirmation',async kind=>{
  const {room,ws,controller,show}=trial();
  ws.onmessage!({data:'peer-joined'});
  const abort=vi.fn(),save=vi.fn(),pending=vi.fn(async()=>({id:'one'}));
  const book={pair:pending,abort,confirm:save} as unknown as PairBook;
  const pair={
    kind,code:'123456',pub:new Uint8Array(65),h:new Uint8Array(32),
    read:async(id:number)=>{if(id===34) room.close();return {id,answer:1,ok:1};},
    send:async()=>{},
  };
  const compare=vi.fn(async()=>true);
  const ui={origin:'https://run.example',pcName:'PC',signal:controller.signal,show,compare};
  await expect(confirm(room,ui,pair,book)).rejects.toThrow();
  expect(compare).toHaveBeenCalledWith('123456',kind);
  const name=kind===2?'iPhone':'Android phone';
  expect(pending).toHaveBeenCalledWith(expect.objectContaining({kind,name}),expect.any(Number));
  expect(abort.mock.calls).toEqual([['one']]);
  expect(save).not.toHaveBeenCalled();
});

function trial(){
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket',Socket);
  const controller=new AbortController();
  const show=vi.fn();
  const room=open({origin:'https://run.example',signal:controller.signal,show},
    {room:'room',hash:'hash',matrix:[[true]]});
  const ws=Socket.latest;
  ws.onopen!();
  expect(show).toHaveBeenCalledWith([[true]]);
  return {room,ws,show,controller};
}

it.each(['cancel','refused','expiry'])('retires the QR after %s and never reopens it',async fault=>{
  const {room,ws,show,controller}=trial();
  const closed=expect(room.joined()).rejects.toThrow();
  if(fault==='expiry'){
    vi.advanceTimersByTime(119999);
    expect(ws.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
  } else if(fault==='refused') ws.onmessage!({data:'join-refused'});
  else controller.abort();
  await closed;
  expect(room.signal.reason instanceof CodeExpired).toBe(fault==='expiry');
  ws.onmessage!({data:'peer-joined'});
  expect(show).toHaveBeenLastCalledWith(null);
  expect(ws.close).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('removes the QR on join, then bounds the handshake to ten seconds',async()=>{
  const {room,ws,show}=trial();
  ws.onmessage!({data:'peer-joined'});
  await room.joined();
  expect(show).toHaveBeenLastCalledWith(null);
  const end=expect(room.next()).rejects.toThrow();
  vi.advanceTimersByTime(10000);
  await end;
  expect(ws.close).toHaveBeenCalledOnce();
});

it('uses a separate socket and preserves the first deadline after a late claim',()=>{
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket',Socket);
  const wire=open({origin:'https://staging.run.synthetos.com',local:true,signal:new AbortController().signal,show:vi.fn()},
    {room:'test',hash:'offer',matrix:[[true]]});
  const ws=Socket.latest;
  ws.protocol='run-pendant.local.v2';
  ws.onopen!();
  expect(wire.signal.aborted).toBe(false);
  vi.advanceTimersByTime(119000);
  ws.onmessage!({data:'peer-joined'});
  wire.timeout(60000);
  vi.advanceTimersByTime(1000);
  expect(wire.signal.reason).toBeInstanceOf(CodeExpired);
});

function localClaim(){
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket',Socket);
  const wire=open({origin:'https://staging.run.synthetos.com',local:true,signal:new AbortController().signal,show:vi.fn()},
    {room:'test',hash:'offer',matrix:[[true]]});
  const ws=Socket.latest;
  ws.protocol='run-pendant.local.v2';
  ws.onopen!();
  ws.onmessage!({data:'peer-joined'});
  wire.timeout(61000);
  return {wire,ws};
}

it.each([4001,4003,1006])('distinguishes relay expiry from a broken link (%i)',code=>{
  const {wire,ws}=localClaim();
  vi.advanceTimersByTime(59999);
  ws.onclose!({code});
  expect(wire.signal.aborted).toBe(true);
  expect(wire.signal.reason instanceof CodeExpired).toBe(code!==1006);
});

it('ends entry exactly sixty seconds after the claim even when the offer has time left',()=>{
  const {wire}=localClaim();
  vi.advanceTimersByTime(59999);
  expect(wire.signal.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  expect(wire.signal.reason).toBeInstanceOf(CodeExpired);
});

it('preserves the second scan reason when the relay closes immediately afterwards',()=>{
  const {wire,ws}=localClaim();
  ws.onmessage!({data:'scanned-twice'});
  ws.onclose!({code:4002});
  expect(wire.signal.reason).toBe(scannedTwice);
});

it.each([0,60000])('finishes saving after a last-second approval, scan at %i ms',async at=>{
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket',Socket);
  const signal=new AbortController().signal;
  const ui={local:true,origin:'https://run.example',signal,show:vi.fn(),pcName:'PC',
    compare:()=>new Promise<boolean>(resolve=>setTimeout(()=>resolve(true),59500))};
  const room=open(ui,{room:'room',hash:'hash',matrix:[[true]]});
  const ws=Socket.latest;
  ws.protocol='run-pendant.local.v2';
  ws.onopen!();
  vi.advanceTimersByTime(at);
  ws.onmessage!({data:'peer-joined'});
  const book={pair:async()=>({id:'one'}),abort:vi.fn(),confirm:async()=>({id:'one'})} as unknown as PairBook;
  const pair={
    kind:3 as const,code:'123456',pub:new Uint8Array(65),h:new Uint8Array(32),
    async read(id:number){
      if(id===34) await new Promise<void>(resolve=>setTimeout(resolve,900));
      return {id,answer:1,ok:1};
    },
    async send(record:unknown){ws.send(record);},
  };
  const result=expect(confirm(room,ui,pair,book)).resolves.toEqual({id:'one'});
  await vi.advanceTimersByTimeAsync(59499);
  expect(ws.send).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  await result;
  expect(ws.send.mock.calls).toMatchObject([[{id:80}],['saving'],[{id:81}],[{id:83}]]);
  room.close();
});
