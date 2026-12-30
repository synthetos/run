import { expect, it, vi } from 'vitest';
import { hostRooms } from '../src/cloud/pendantV2/host.ts';
import { PcRoom } from '../src/cloud/pendantV2/pcRoom.ts';
import { readSession } from '../src/cloud/account.ts';
import { generate } from '../src/cloud/pendantV2/crypto.ts';

it('preserves the staging grant without exposing legacy pairing',async()=>{
  const result = await readSession(async()=>Response.json({
    account:{subject:'a',canConnect:true}, pendantV2:true,
  }));
  expect(result.signedIn).toMatchObject(enabled);
  expect(result.signedIn).not.toHaveProperty('pendant');
});

const enabled = {subject:'a', pendantV2:true as const};
function setup() {
  const live = new AbortController();
  const request = vi.fn(async (_name:string, _options:LockOptions, run:()=>Promise<void>)=>run());
  const locks = {request} as unknown as LockManager;
  const ready = vi.fn();
  return {live, request, locks, ready};
}

it('reopens the host account database after lock transfer and retires the old writer',async()=>{
  const rows=new Map<string,unknown>();
  const db={
    close:vi.fn(),
    transaction(_table:string,_mode:string,options:IDBTransactionOptions){
      expect(options.durability).toBe('strict');
      const tx={oncomplete:()=>{},objectStore:()=>({
        put:(row:unknown,key:string[])=>rows.set(key.join('/'),structuredClone(row)),
        get(key:string[]){
          const result={result:structuredClone(rows.get(key.join('/'))),onsuccess:()=>{}};
          queueMicrotask(()=>{result.onsuccess();tx.oncomplete();});
          return result;
        },
      })};
      return tx;
    },
  };
  vi.stubGlobal('indexedDB',{open:()=>{
    const request={result:db,onsuccess:()=>{}};
    queueMicrotask(()=>request.onsuccess());
    return request;
  }});
  function acquire(){
    const {live,locks,ready}=setup();
    const done=hostRooms(enabled,live.signal,locks,ready);
    const host=ready.mock.calls[0]![0] as Parameters<Parameters<typeof hostRooms>[3]>[0];
    return {book:host.pairings,release:()=>{live.abort();return done;}};
  }
  try{
    const first=acquire();
    await first.book.create(await generate());
    const peer=await first.book.pair({pub:(await generate()).pub,h:new Uint8Array(32),name:'phone',kind:3},1);
    await first.book.confirm(peer.id,2);
    await first.book.saveCounter(peer.id,2,3);
    await first.release();
    await expect(first.book.saveCounter(peer.id,3,4)).rejects.toThrow();
    const second=acquire();
    expect([...rows.keys()]).toEqual(['pendant:a/pc']);
    expect((await second.book.load(4))?.peers[0]).toMatchObject({id:peer.id,n:2,state:'confirmed'});
    await expect(second.book.saveCounter(peer.id,2,5)).rejects.toThrow();
    await second.release();
  }finally{vi.unstubAllGlobals();}
});

it('requires the explicit grant, LIVE lifetime and Web Locks',async()=>{
  const {live,request,locks,ready} = setup();
  await hostRooms({subject:'a'}, live.signal, locks, ready);
  await hostRooms(enabled, live.signal, undefined, ready);
  live.abort();
  await hostRooms(enabled, live.signal, locks, ready);
  expect(request).not.toHaveBeenCalled();
  expect(ready).not.toHaveBeenCalled();
});

it('holds the account lock until LIVE loss, then retires every dialer',async()=>{
  const {live,request,locks,ready} = setup();
  const held = hostRooms(enabled, live.signal, locks, ready);
  expect(request).toHaveBeenCalledWith('synthetos-pendant:a',
    {mode:'exclusive',signal:live.signal},expect.any(Function));
  const host = ready.mock.calls[0]![0];
  const events = {frame:vi.fn(),notice:vi.fn(),ended:vi.fn(),signedOut:vi.fn(),disarm:vi.fn(),grants:vi.fn()};
  const rooms = [1,2,3,4].map(i=>host.add(String(i),events));
  expect(host.add('5',events)).toBeUndefined();
  const stopped = vi.spyOn(PcRoom.prototype,'stop');
  host.remove('1');
  expect(host.add('5',events)).toBeDefined();
  live.abort();
  await held;
  expect(stopped).toHaveBeenCalledTimes(5);
  stopped.mockRestore();
  await rooms[0].start(new Uint8Array(32));
  expect(rooms[0].send(new Uint8Array(1))).toBe(false);
  expect(host.add('1',events)).toBeUndefined();
});

it('releases the lock and informs all peers on an account change',async()=>{
  const {live,locks,ready} = setup();
  const held = hostRooms(enabled,live.signal,locks,ready);
  const host = ready.mock.calls[0]![0];
  const events = {frame:vi.fn(),notice:vi.fn(),ended:vi.fn(),signedOut:vi.fn(),disarm:vi.fn(),grants:vi.fn()};
  const room = host.add('1',events);
  host.add('2',events);
  vi.stubGlobal('location',{origin:'https://run.example'});
  vi.stubGlobal('fetch',async()=>Response.json({account:null}));
  try {
    await room.start(new Uint8Array(32));
    await held;
    expect(events.signedOut).toHaveBeenCalledTimes(2);
    expect(host.add('3',events)).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
    live.abort();
  }
});

it('cannot start after loss of LIVE while queued for another tab',async()=>{
  const {live,request,locks,ready} = setup();
  request.mockImplementationOnce(async (_name,_options,run)=>{live.abort();await run();});
  await hostRooms(enabled, live.signal, locks, ready);
  expect(ready).not.toHaveBeenCalled();
});
