import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hostRooms } from '../src/cloud/pendantV2/host.ts';
import { InvalidOffer } from '../src/cloud/pendantV2/watchSession.ts';
import { aes } from '../src/cloud/pendantV2/crypto.ts';
import { Sender } from '../../../packages/pendant-wire/src/frames.ts';
import { Receiver } from '../../../packages/pendant-wire/src/receiver.ts';
import { board } from './loopback/board.ts';

type Host = Parameters<Parameters<typeof hostRooms>[3]>[0];
const name = 'synthetos-pendant:a';

class Socket {
  static count = 0;
  static live = new Set<Socket>();
  static refuse = false;
  protocol = Socket.refuse ? '' : 'run-pendant.v2';
  onopen?:()=>void;
  onclose?:()=>void;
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

async function start(local=false) {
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
  const events = {...(local?{candidate:vi.fn()}:{}),frame:vi.fn(),notice:vi.fn(),ended:vi.fn(),signedOut:vi.fn(),disarm:vi.fn(),grants:vi.fn()};
  const rooms=[1,2,3,4].map(i=>host.add(String(i),events)!);
  await Promise.all(rooms.map((room,i)=>room.start(new Uint8Array(32).fill(i+1))));
  return {controller,held,locks,host,events,rooms};
}

it('routes session records independently of control grants',async()=>{
  const {rooms,controller,held}=await start();
  try {
    const session=vi.fn(),control=vi.fn();
    for(const id of [35,37,36,4,18]) rooms[0]!.dispatchRelay({id},session,control);
    expect(session.mock.calls.map(([r])=>r.id)).toEqual([35,37,36]);
    expect(control.mock.calls.map(([r])=>r.id)).toEqual([4]);
  }finally{controller.abort();await held;}
});

it('holds one early watch offer until spacing permits, inside the original Hello deadline',async()=>{
  const {rooms,controller,held}=await start();
  const room=rooms[0]!;
  try{
    await room.handshake(async()=>1);
    await vi.advanceTimersByTimeAsync(328);
    const accept=vi.fn(()=>new Promise<void>(()=>{}));
    const pending=expect(room.handshake(accept,true)).rejects.toThrow('Handshake timeout');
    await vi.advanceTimersByTimeAsync(671);
    expect(accept).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(accept).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(9328);
    await pending;
  }finally{controller.abort();await held;}
});

it('a cancelled watch offer never consumes a start or runs after the room closes',async()=>{
  const {rooms,controller,held}=await start();
  const room=rooms[0]!;
  try{
    await room.handshake(async()=>1);
    const accept=vi.fn(async()=>2);
    const pending=expect(room.handshake(accept,true)).rejects.toThrow('Room ended');
    await room.start(new Uint8Array(32).fill(8));
    await pending;
    await vi.advanceTimersByTimeAsync(1000);
    expect(accept).not.toHaveBeenCalled();
    await expect(room.handshake(accept)).resolves.toBe(2);
  }finally{controller.abort();await held;}
});

it('spaces five starts per rolling minute per pendant across replacements',async()=>{
  const {rooms,host,events,controller,held}=await start();
  try{
    const accept=vi.fn(async()=>1);
    const one=rooms[0]!;
    await one.handshake(accept);
    await vi.advanceTimersByTimeAsync(999);
    await expect(one.handshake(accept)).rejects.toThrow();
    await rooms[1]!.handshake(accept);
    await vi.advanceTimersByTimeAsync(1);
    for(let i=0;i<4;i++){
      await one.handshake(accept);
      await vi.advanceTimersByTimeAsync(1000);
    }
    host.remove('1');
    const next=host.add('1',events)!;
    await next.start(new Uint8Array(32).fill(5));
    await expect(next.handshake(accept)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(54999);
    await expect(next.handshake(accept)).rejects.toThrow('Handshake unavailable');
    await vi.advanceTimersByTimeAsync(1);
    await next.handshake(accept);
    expect(accept).toHaveBeenCalledTimes(7);
  }finally{controller.abort();await held;}
});

it.each([599999,600000])('counts bad offers in a rolling ten minutes at %i ms',async elapsed=>{
  const {rooms,controller,held}=await start();
  try{
    const one=rooms[0]!;
    const invalid=async()=>{throw new InvalidOffer();};
    await expect(one.handshake(invalid)).rejects.toBeInstanceOf(InvalidOffer);
    await vi.advanceTimersByTimeAsync(300000);
    await expect(one.handshake(invalid)).rejects.toBeInstanceOf(InvalidOffer);
    await vi.advanceTimersByTimeAsync(elapsed-300000);
    await expect(one.handshake(invalid)).rejects.toBeInstanceOf(InvalidOffer);
    await vi.advanceTimersByTimeAsync(1000);
    const next=one.handshake(async()=>1);
    if(elapsed===599999) await expect(next).rejects.toThrow('Handshake unavailable');
    else await expect(next).resolves.toBe(1);
  }finally{controller.abort();await held;}
});

it.each(['remove','host close','relay end'])('cancels a waiting handshake on %s',async reason=>{
  const {rooms,host,events,controller,held}=await start();
  try{
    const one=rooms[0]!;
    await one.start(new Uint8Array(32).fill(1));
    const socket=[...Socket.live].at(-1)!;
    socket.onopen!();
    let finish!:()=>void;
    const pending=one.handshake(()=>new Promise<void>(resolve=>{finish=resolve;}));
    const cancelled=expect(pending).rejects.toThrow('Room ended');
    if(reason==='remove') host.remove('1');
    else if(reason==='host close') host.close();
    else {
      socket.onclose!();
      expect(events.ended).toHaveBeenCalledOnce();
    }
    finish();
    await cancelled;
  }finally{controller.abort();await held;}
});

it('ignores wall clock jumps during a handshake and between starts',async()=>{
  const {rooms,controller,held}=await start();
  const clock=vi.spyOn(Date,'now');
  try{
    const one=rooms[0]!;
    const now=Date.now();
    await expect(one.handshake(async()=>{
      clock.mockReturnValue(now+86400000);
      return 1;
    })).resolves.toBe(1);
    await expect(one.handshake(async()=>2)).rejects.toThrow('Handshake unavailable');
    clock.mockReturnValue(now-86400000);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(one.handshake(async()=>3)).resolves.toBe(3);
  }finally{clock.mockRestore();controller.abort();await held;}
});

it('retires pending handshakes when the host replaces the room',async()=>{
  const {rooms,controller,held}=await start();
  try{
    const one=rooms[0]!;
    let complete!:()=>void;
    const pending=one.handshake(()=>new Promise<void>(resolve=>{complete=resolve;}));
    const failed=expect(pending).rejects.toThrow('Room ended');
    await one.start(new Uint8Array(32).fill(8));
    complete();
    await failed;
    await vi.advanceTimersByTimeAsync(1000);
    await expect(one.handshake(async()=>1)).resolves.toBe(1);
  }finally{controller.abort();await held;}
});

it('times out at ten seconds without counting silence as a bad offer',async()=>{
  const {rooms,controller,held}=await start();
  try{
    const one=rooms[0]!;
    for(let i=0;i<3;i++){
      const pending=one.handshake(()=>new Promise<number>(()=>{}));
      const failed=expect(pending).rejects.toThrow('timeout');
      await vi.advanceTimersByTimeAsync(9999);
      await expect(one.handshake(async()=>1)).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(1);
      await failed;
    }
    await expect(one.handshake(async()=>1)).resolves.toBe(1);
  }finally{controller.abort();await held;}
});

it('pauses the same room for five minutes only after three invalid offers',async()=>{
  const {rooms,controller,held}=await start();
  try{
    const one=rooms[0]!;
    for(let i=0;i<3;i++){
      await expect(one.handshake(async()=>{throw new InvalidOffer();})).rejects.toBeInstanceOf(InvalidOffer);
      await vi.advanceTimersByTimeAsync(1000);
    }
    await one.start(new Uint8Array(32).fill(1));
    await vi.advanceTimersByTimeAsync(298999);
    await expect(one.handshake(async()=>1)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1);
    await expect(one.handshake(async()=>1)).resolves.toBe(1);
  }finally{controller.abort();await held;}
});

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

it('checks direct frames at delivery, including Step sealed before sign-out and stops after replacement',async()=>{
  const {host,rooms,controller,held,events}=await start();
  try {
    vi.useRealTimers();
    const fake=await board(7,'1234567890123456');
    const {jobRun}=await fake.advance();
    let peer=rooms[0]!;
    const key=await aes(crypto.getRandomValues(new Uint8Array(32)));
    const sender=new Sender(key.seal);
    const motion=vi.fn();
    const replies=vi.fn(async (_row:unknown)=>{});
    const pending:Promise<void>[]=[];
    const decisions:boolean[]=[];
    const disarm=vi.fn();
    const receiver=new Receiver(key.open,{end:vi.fn(),reply(record,kind){
      if(kind==='copy' && record.id===4) pending.push(fake.replay(record,replies));
    },deliver(rows,channel){
      if(channel!=='cmd' && channel!=='rt') throw new Error('expected direct channel');
      for(const row of rows) decisions.push(peer.dispatchDirect(channel,row,record=>{
        if(record.id===4) pending.push(fake.stop(record,replies));
        else if(record.id===17) disarm(record);
        else motion(record);
      }));
    }});
    async function seal(channel:'cmd'|'rt',row:unknown){
      const context={from:'phone',channel,features:1,axes:7};
      const bytes=await sender.send(context,[row]);
      if(typeof bytes==='string') throw new Error(bytes);
      return ()=>receiver.receive(context,1,bytes);
    }
    async function open(){
      peer.setGrants(full);
      await peer.start(new Uint8Array(32).fill(1));
      const ws=[...Socket.live].at(-1)!;
      ws.onopen!();
      return (data:string)=>ws.onmessage!({data});
    }
    const notice=await open();
    notice('peer-joined');
    const step={id:18,cmdId:1,tickSeq:1,challenge:[1,2],machine:7,dir:1,distance:1000,feed:300000};
    await (await seal('cmd',step))();
    const delayed=await seal('cmd',{...step,cmdId:2});
    notice('peer-signed-out');
    await delayed();
    host.remove('1');
    peer=host.add('1',events)!;
    const replay=await open();
    await (await seal('cmd',{...step,cmdId:3}))();
    expect(peer.caps).toBe(0);
    await (await seal('rt',{id:4,machine:7,opId:1,action:1,target:0}))();
    await (await seal('rt',{id:17,armId:1,reason:1}))();
    await Promise.all(pending);
    expect(decisions).toEqual([true,false,false,true,true]);
    expect(disarm).toHaveBeenCalledExactlyOnceWith({id:17,armId:1,reason:1});
    expect(fake.written()).toBe(1);
    expect(replies).toHaveBeenLastCalledWith(expect.objectContaining({id:66,opId:1,phase:3}));
    replay('peer-signed-out');
    replay('peer-joined');
    await (await seal('cmd',{...step,cmdId:4}))();
    expect(motion).toHaveBeenCalledOnce();
    for(const request of [{opId:1,action:1,target:0},{opId:2,action:4,target:jobRun}]){
      await (await seal('rt',{id:4,machine:7,...request}))();
      await Promise.all(pending);
      expect(replies).toHaveBeenLastCalledWith(expect.objectContaining({id:66,opId:request.opId,phase:3}));
    }
    expect(decisions).toEqual([true,false,false,true,true,false,true]);
    expect(fake.stopped()).toBe(true);
    expect(fake.written()).toBe(2);
  } finally {controller.abort();await held;}
});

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
    expect(first.accepts('relay',17)).toBe(true);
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

it('lets the paired phone return after three bad provisional hellos without lifting the start budget',async()=>{
  const {rooms,controller,held}=await start(true);
  const room=rooms[0]!;
  try{
    for(let i=0;i<3;i++){
      await expect(room.handshake(async()=>{throw new InvalidOffer();})).rejects.toBeInstanceOf(InvalidOffer);
      await vi.advanceTimersByTimeAsync(10000);
    }
    await expect(room.handshake(async()=>1)).resolves.toBe(1);
    await expect(room.handshake(async()=>2)).rejects.toThrow('Handshake unavailable');
    await vi.advanceTimersByTimeAsync(1000);
    await expect(room.handshake(async()=>3)).resolves.toBe(3);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(room.handshake(async()=>4)).rejects.toThrow('Handshake unavailable');
  }finally{controller.abort();await held;}
});
