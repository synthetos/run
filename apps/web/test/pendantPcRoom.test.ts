import { afterEach, expect, it, vi } from 'vitest';
import { PcRoom } from '../src/cloud/pendantV2/pcRoom.ts';
import { aes, type Bytes } from '../src/cloud/pendantV2/crypto.ts';
import { Sender } from '../../../packages/pendant-wire/src/frames.ts';
import { Receiver } from '../../../packages/pendant-wire/src/receiver.ts';
import type { decodeStructure } from '../../../packages/pendant-wire/src/index.ts';
import { board } from './loopback/board.ts';

const hash = Uint8Array.from(Buffer.from('3c3590d75d096f9607487f6b1d7e79612435dd1f89f6c3bcf70b3d786956c0b4','hex'));
class Socket {
  static instances: Socket[] = [];
  protocol = 'run-pendant.v2';
  onopen?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  onclose?: () => void;
  onerror?: () => void;
  close = vi.fn();
  send = vi.fn();
  readonly url: string;
  readonly protocols: string[];
  constructor(url: string, protocols: string[]) {
    this.url=url;
    this.protocols=protocols;
    Socket.instances.push(this);
  }
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); Socket.instances.length = 0; });
function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('location', { origin: 'https://run.example' });
  vi.stubGlobal('WebSocket', Socket);
  const events = { notice:vi.fn(), frame:vi.fn(), ended:vi.fn(), signedOut:vi.fn(), disarm:vi.fn(), grants:vi.fn() };
  const session = vi.fn(async () => Response.json({pendantV2:true,account:{subject:'a',canConnect:true}}));
  vi.stubGlobal('fetch', session);
  return { room:new PcRoom('a',events), events, session };
}
it('holds caps on a replacement socket even when the room number stays the same',async()=>{
  const {room}=setup();
  await room.start(hash);
  const ws=Socket.instances[0]!;
  ws.onopen!();
  ws.onmessage!({data:'peer-joined'});
  room.setGrants({caps:1,capX:0,capY:0,capZ:0,stepMax:0,wheelSteps:0,holdMs:0,maxHold:0,armIdle:0});
  expect(room.caps).toBe(1);
  ws.onclose!();
  await vi.advanceTimersByTimeAsync(1300);
  const next=Socket.instances[1]!;
  next.onopen!();
  expect(room.caps).toBe(0);
  room.stop();
});
it('keeps the relay open and never redials on phone sign-out',async()=>{
  const {room,events,session}=setup();
  await room.start(hash);
  const ws=Socket.instances[0]!;
  ws.onopen!();
  ws.onmessage!({data:'peer-signed-out'});
  await vi.advanceTimersByTimeAsync(60000);
  expect(ws.close).not.toHaveBeenCalled();
  expect(Socket.instances).toHaveLength(1);
  expect(session).toHaveBeenCalledTimes(3);
  expect(events.ended).not.toHaveBeenCalled();
  expect(events.signedOut).not.toHaveBeenCalled();
  expect(events.disarm).toHaveBeenCalledWith({id:70,code:1,arg:2});
  expect(events.notice).not.toHaveBeenCalled();
  ws.onmessage!({data:new ArrayBuffer(32)});
  expect(events.frame).toHaveBeenCalledOnce();
  expect(room.send(new Uint8Array(32))).toBe(true);
  room.stop();
});

const full={caps:1023,capX:50,capY:50,capZ:50,stepMax:1,wheelSteps:1,holdMs:200,maxHold:20,armIdle:30};
it('restricts only that peer across redials and ignores repeated notices and later attempts to raise grants',async()=>{
  const {room,events}=setup();
  await room.start(hash);
  const first=Socket.instances[0]!;
  first.onopen!();
  first.onmessage!({data:'peer-joined'});
  room.setGrants(full);
  expect(events.grants).toHaveBeenCalledWith({...full,id:68,gen:1});
  first.onmessage!({data:'peer-signed-out'});
  expect(events.grants).toHaveBeenLastCalledWith({id:68,gen:2,caps:15,capX:0,capY:0,capZ:0,stepMax:0,
    wheelSteps:0,holdMs:0,maxHold:0,armIdle:0});
  expect(room.caps).toBe(15);
  first.onclose!();
  await vi.advanceTimersByTimeAsync(1250);
  const second=Socket.instances[1]!;
  second.onopen!();
  expect(room.caps).toBe(0);
  second.onmessage!({data:'peer-signed-out'});
  second.onmessage!({data:'peer-joined'});
  expect(second.close).not.toHaveBeenCalled();
  expect(events.disarm).toHaveBeenCalledOnce();
  expect(events.grants).toHaveBeenCalledTimes(2);
  room.setGrants(full);
  expect(room.caps).toBe(15);
  room.setGrants({...full,caps:7});
  expect(room.caps).toBe(7);
  expect(events.grants).toHaveBeenNthCalledWith(3,expect.objectContaining({caps:15,gen:3}));
  expect(events.grants).toHaveBeenLastCalledWith(expect.objectContaining({caps:7,gen:4}));
  room.stop();
});

type Row=NonNullable<ReturnType<typeof decodeStructure>>;
it('does not reuse a prior room admission when the next numbered session opens',async()=>{
  const {room,events}=setup();
  await room.start(hash);
  const first=Socket.instances[0]!;
  first.onopen!();
  first.onmessage!({data:'peer-joined'});
  room.setGrants(full);
  expect(room.caps).toBe(1023);
  await room.start(new Uint8Array(32).fill(9));
  room.setGrants(full);
  const next=Socket.instances[1]!;
  next.onopen!();
  next.onmessage!({data:new ArrayBuffer(32)});
  expect(events.frame).toHaveBeenCalledOnce();
  expect(room.caps).toBe(0);
  next.onmessage!({data:'peer-signed-out'});
  expect(room.caps).toBe(15);
  room.stop();
});
async function direction(from:'phone'|'pc') {
  const key=await aes(crypto.getRandomValues(new Uint8Array(32)));
  const sender=new Sender(key.seal);
  const records:Row[]=[];
  const receiver=new Receiver(key.open,{deliver:rows=>records.push(...rows),end:vi.fn()});
  const context={from,channel:'relay',features:1,axes:7} as const;
  return {
    records,
    receive:(bytes:Bytes)=>receiver.receive(context,1,bytes),
    async seal(...rows:unknown[]) {
      const bytes=await sender.send(context,rows);
      if (typeof bytes==='string') throw new Error(bytes);
      return bytes;
    },
  };
}

it('delivers reduced Grants and both stop receipts over the same encrypted link after revocation',async()=>{
  const fake=await board(7,'1234567890123456');
  const {jobRun}=await fake.advance();
  const phone=await direction('phone');
  const pc=await direction('pc');
  const {room,events}=setup();
  vi.useRealTimers(); // The simulated board awaits real task turns while draining writes.
  await room.start(hash);
  const ws=Socket.instances[0]!;
  ws.onopen!();
  ws.onmessage!({data:'peer-joined'});
  room.setGrants(full);
  ws.onmessage!({data:'peer-signed-out'});
  const event={...events.disarm.mock.calls[0]![0],seq:1};
  const transmit=async(...records:unknown[])=>{
    expect(room.send(await pc.seal(...records))).toBe(true);
    await pc.receive(ws.send.mock.calls.at(-1)![0]);
  };
  await transmit(event,events.grants.mock.calls.at(-1)![0]);
  expect(pc.records).toMatchObject([{id:70,code:1,arg:2},{id:68,caps:15,gen:2}]);
  for(const request of [{opId:1,action:1,target:0},{opId:2,action:4,target:jobRun}]) {
    const frame=await phone.seal({id:4,machine:7,...request});
    ws.onmessage!({data:frame.buffer});
    await phone.receive(events.frame.mock.calls.at(-1)![0]);
    await fake.stop(phone.records.shift()!,transmit);
    expect(pc.records.at(-1)).toMatchObject({id:66,opId:request.opId,phase:3});
  }
  expect(fake.stopped()).toBe(true);
  expect(fake.written()).toBe(2);
  expect(ws.close).not.toHaveBeenCalled();
  room.stop();
});

it('opens the design room with a bound hash, ignores retired callbacks and enforces frame limits',async()=>{
  const { room,events }=setup();
  await room.start(hash);
  const first=Socket.instances[0]!;
  expect(first.url).toBe('wss://run.example/api/pendant/s/kw0E5wYV19ByfY7FSyHuaw/pc');
  expect(first.protocols).toEqual(['run-pendant.v2',Buffer.from(hash).toString('base64url')]);
  first.onopen!();
  first.onmessage!({data:'peer-joined'});
  expect(events.notice).toHaveBeenCalledWith('peer-joined');
  const stale=first.onmessage!;
  expect(room.send(new Uint8Array(2049))).toBe(false);
  expect(room.send(new Uint8Array(10))).toBe(true);
  await room.start(hash);
  expect(first.close).toHaveBeenCalledOnce();
  stale({data:new ArrayBuffer(1)});
  expect(events.frame).not.toHaveBeenCalled();
  const next=Socket.instances[1]!;
  next.onopen!();
  next.onmessage!({data:new ArrayBuffer(2049)});
  expect(events.ended).toHaveBeenCalledOnce();
  expect(room.send(new Uint8Array(1))).toBe(false);
  room.stop();
});
it('does not start under an unverified account or confuse unavailable with signed out',async()=>{
  const { room,events,session }=setup();
  session.mockRejectedValueOnce(new Error('offline'));
  await room.start(hash);
  expect(Socket.instances).toHaveLength(0);
  // The first unavailable check now uses the same 1 s ±25% retry as a redial.
  await vi.advanceTimersByTimeAsync(1250);
  expect(Socket.instances).toHaveLength(1);
  Socket.instances[0]!.onopen!();
  session.mockResolvedValue(Response.json({account:null,unavailable:true}));
  await vi.advanceTimersByTimeAsync(30000);
  expect(events.signedOut).not.toHaveBeenCalled();
  room.stop();
});
it('a busy upgrade takes the next step and spends no client opening',async()=>{
  const { room,events }=setup();
  await room.start(hash);
  // Browser WebSocket exposes a failed 409 upgrade as error, with no HTTP status.
  for(let i=0;i<32;i++){
    const ws=Socket.instances[i]!;
    ws.onerror!();
    await vi.advanceTimersByTimeAsync(749);
    expect(Socket.instances).toHaveLength(i+1);
    await vi.advanceTimersByTimeAsync(501);
    expect(Socket.instances).toHaveLength(i+2);
  }
  Socket.instances.at(-1)!.onopen!();
  expect(room.send(new Uint8Array(1))).toBe(true);
  expect(events.ended).not.toHaveBeenCalled();
  room.stop();
});

it('does not open a socket under a legacy grant',async()=>{
  const {room,session,events}=setup();
  session.mockResolvedValue(Response.json({pendant:true,account:{subject:'a',canConnect:true}}));
  await room.start(hash);
  expect(Socket.instances).toHaveLength(0);
  expect(events.signedOut).not.toHaveBeenCalled();
  expect(events.ended).toHaveBeenCalledOnce();
});

it('rechecks the grant before redial and retires a lost grant on the periodic check',async()=>{
  for (const redial of [true,false]) {
    const {room,events,session}=setup();
    await room.start(hash);
    const socket=Socket.instances.at(-1)!;
    socket.onopen!();
    session.mockImplementation(async()=>Response.json({account:{subject:'a',canConnect:true}}));
    if (redial) socket.onclose!();
    await vi.advanceTimersByTimeAsync(redial ? 1300 : 30000);
    expect(session).toHaveBeenCalledTimes(2);
    expect(Socket.instances.at(-1)).toBe(socket);
    expect(socket.close).toHaveBeenCalledOnce();
    expect(events.ended).toHaveBeenCalled();
    expect(events.signedOut).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  }
});

it('does not redial after an account change or a late answer to a cancelled check',async()=>{
  const {room,events,session}=setup();
  await room.start(hash);
  const first=Socket.instances[0]!;
  let release!:(value:Response)=>void;
  session.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
  first.onerror!();
  room.wake();
  expect(session).toHaveBeenCalledTimes(2);
  session.mockResolvedValueOnce(Response.json({pendantV2:true,account:{subject:'b',canConnect:true}}));
  room.wake();
  release(Response.json({pendantV2:true,account:{subject:'a',canConnect:true}}));
  await vi.advanceTimersByTimeAsync(3000);
  expect(events.signedOut).toHaveBeenCalledOnce();
  expect(Socket.instances).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('ends the session on account change without redialing',async()=>{
  const { room,events,session }=setup();
  await room.start(hash);
  Socket.instances[0]!.onopen!();
  session.mockResolvedValue(Response.json({account:null}));
  await vi.advanceTimersByTimeAsync(90000);
  expect(events.signedOut).toHaveBeenCalledOnce();
  expect(Socket.instances).toHaveLength(1);
  expect(Socket.instances[0]!.close).toHaveBeenCalledOnce();
});
