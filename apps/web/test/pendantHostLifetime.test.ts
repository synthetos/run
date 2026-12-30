import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hostRooms } from '../src/cloud/pendantV2/host.ts';

type Host = Parameters<Parameters<typeof hostRooms>[3]>[0];
const name = 'synthetos-pendant:a';

class Socket {
  static count = 0;
  static live = new Set<Socket>();
  static refuse = false;
  protocol = Socket.refuse ? '' : 'run-pendant.v2';
  onopen?:()=>void;
  onmessage?:(event:{data:string})=>void;
  constructor() {
    Socket.count++;
    Socket.live.add(this);
    if (Socket.refuse) void Promise.resolve().then(()=>this.onopen?.());
  }
  close() { Socket.live.delete(this); }
}

beforeEach(()=>{
  vi.useFakeTimers();
  vi.stubGlobal('location',{origin:'https://run.example'});
  vi.stubGlobal('WebSocket',Socket);
  vi.stubGlobal('fetch',async()=>Response.json({pendantV2:true,account:{subject:'a',canConnect:true}}));
});

afterEach(()=>{
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Socket.live.clear();
  Socket.count=0;
  Socket.refuse=false;
});

async function start() {
  const controller = new AbortController();
  let stolen!:()=>void;
  let host!:Host;
  // A stolen lock rejects the original request while its callback keeps running.
  const locks = {request:(key:string,options:LockOptions,run:()=>Promise<void>)=>{
    expect(key).toBe(name);
    if (options.steal) {
      stolen();
      return run();
    }
    const loss = new Promise<never>((_,reject)=>{stolen=()=>reject(new DOMException('stolen','AbortError'));});
    return Promise.race([run(),loss]);
  }} as unknown as LockManager;
  const held = hostRooms({subject:'a',pendantV2:true},controller.signal,locks,value=>{host=value;});
  const events = {frame:vi.fn(),notice:vi.fn(),ended:vi.fn(),signedOut:vi.fn(),disarm:vi.fn(),grants:vi.fn()};
  const rooms=[1,2,3,4].map(i=>host.add(String(i),events)!);
  await Promise.all(rooms.map((room,i)=>room.start(new Uint8Array(32).fill(i+1))));
  return {controller,held,locks,host,events,rooms};
}

it('a notice before the first grant restricts that phone alone, even on a fresh socket',async()=>{
  const {rooms,controller,held,events}=await start();
  try {
    for (const ws of Socket.live) ws.onopen!();
    await rooms[0]!.start(new Uint8Array(32).fill(1));
    const replacement=[...Socket.live].at(-1)!;
    replacement.onopen!();
    replacement.onmessage!({data:'peer-signed-out'});
    for (const ws of Socket.live) if (ws!==replacement) ws.onmessage!({data:'peer-joined'});
    for (const room of rooms) room.setGrants({caps:1015,capX:1,capY:1,capZ:1,stepMax:1,wheelSteps:1,holdMs:1,maxHold:1,armIdle:1});
    expect(rooms.map(room=>room.caps)).toEqual([7,1015,1015,1015]);
    expect(events.disarm).toHaveBeenCalledOnce();
    expect(events.signedOut).not.toHaveBeenCalled();
    expect(Socket.live.size).toBe(4);
  } finally {controller.abort();await held;}
});

const full={caps:1015,capX:1,capY:1,capZ:1,stepMax:1,wheelSteps:1,holdMs:1,maxHold:1,armIdle:1};

it('keeps grants pending across room recreation and applies revocation to both paths',async()=>{
  const {host,rooms,controller,held,events}=await start();
  try {
    const first=rooms[0]!;
    await first.start(new Uint8Array(32).fill(1));
    const socket=[...Socket.live].at(-1)!;
    first.setGrants(full);
    socket.onopen!();
    expect(first.caps).toBe(0);
    expect(events.grants).not.toHaveBeenCalled();
    socket.onmessage!({data:'peer-joined'});
    expect(first.accepts('cmd',18)).toBe(true);
    expect(first.accepts('relay',18)).toBe(false);
    socket.onmessage!({data:'peer-signed-out'});
    expect(events.grants).toHaveBeenLastCalledWith(expect.objectContaining({caps:7,stepMax:0}));
    for (const id of [2,3,5,16,18,19,21]) expect(first.accepts('cmd',id)).toBe(false);
    expect(first.accepts('rt',2)).toBe(false);
    for(const path of ['relay','rt'] as const) expect(first.accepts(path,4)).toBe(true);
    host.remove('1');
    expect(first.accepts('rt',4)).toBe(false);
    events.grants.mockClear();
    const second=host.add('1',events)!;
    second.setGrants(full);
    await second.start(new Uint8Array(32).fill(1));
    const replacement=[...Socket.live].at(-1)!;
    replacement.onopen!();
    expect(second.caps).toBe(0);
    expect(second.accepts('cmd',18)).toBe(false);
    expect(events.grants).not.toHaveBeenCalled();
    replacement.onmessage!({data:'peer-signed-out'});
    replacement.onmessage!({data:'peer-joined'});
    expect(events.grants).toHaveBeenCalledOnce();
    expect(second.caps).toBe(7);
    expect(second.accepts('cmd',18)).toBe(false);
  } finally {controller.abort();await held;}
});

it('retires all four dialers when another holder steals the lock',async()=>{
  const {locks,held,host,events,controller}=await start();
  try {
    const rejected = expect(held).rejects.toMatchObject({name:'AbortError'});
    await locks.request(name,{steal:true},async()=>{});
    await rejected;
    expect(Socket.live.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(host.add('5',events)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(31000);
    expect(Socket.count).toBe(4);
  } finally { controller.abort(); }
});

it('100 LIVE cycles with open and pending dials leak no sockets or timers',async()=>{
  for (let i=0;i<100;i++) {
    const {controller,held}=await start();
    expect(Socket.live.size).toBe(4);
    for (const ws of Array.from(Socket.live).slice(0,2)) ws.onopen!();
    await vi.advanceTimersByTimeAsync(i%2 ? 2500 : 31000);
    controller.abort();
    await held;
    expect(Socket.live.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  }
  expect(Socket.count).toBeGreaterThan(400);
});

it('four continuously refused dialers spend 120 openings in a ten-minute window',async()=>{
  Socket.refuse=true;
  const {controller,held}=await start();
  await vi.advanceTimersByTimeAsync(599999);
  expect(Socket.count).toBe(120);
  controller.abort();
  await held;
  expect(Socket.live.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
