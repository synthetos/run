import { afterEach, expect, it, vi } from 'vitest';
import { PcRoom } from '../src/cloud/pendantV2/pcRoom.ts';

const hash = Uint8Array.from(Buffer.from('3c3590d75d096f9607487f6b1d7e79612435dd1f89f6c3bcf70b3d786956c0b4','hex'));
class Socket {
  static instances: Socket[] = [];
  protocol = 'run-pendant.v2';
  onopen?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  onclose?: () => void;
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
  const session = vi.fn(async () => Response.json({account:{subject:'a',canConnect:true}}));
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
  await vi.advanceTimersByTimeAsync(1000);
  expect(Socket.instances).toHaveLength(1);
  Socket.instances[0]!.onopen!();
  session.mockResolvedValue(Response.json({account:null,unavailable:true}));
  await vi.advanceTimersByTimeAsync(30000);
  expect(events.signedOut).not.toHaveBeenCalled();
  room.stop();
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
