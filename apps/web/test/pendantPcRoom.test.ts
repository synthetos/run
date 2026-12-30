import { afterEach, expect, it, vi } from 'vitest';
import { PcRoom } from '../src/cloud/pendantV2/pcRoom.ts';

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
  const events = { notice:vi.fn(), frame:vi.fn(), ended:vi.fn(), signedOut:vi.fn() };
  const session = vi.fn(async () => Response.json({pendantV2:true,account:{subject:'a',canConnect:true}}));
  vi.stubGlobal('fetch', session);
  return { room:new PcRoom('a',events), events, session };
}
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
