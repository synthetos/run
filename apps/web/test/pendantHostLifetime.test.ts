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
  const events = {frame:vi.fn(),notice:vi.fn(),ended:vi.fn(),signedOut:vi.fn()};
  await Promise.all([1,2,3,4].map(i=>host.add(String(i),events)!.start(new Uint8Array(32).fill(i))));
  return {controller,held,locks,host,events};
}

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
