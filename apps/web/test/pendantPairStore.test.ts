import { expect, it } from 'vitest';
import { generate, digest } from '../src/cloud/pendantV2/crypto.ts';
import { PairBook } from '../src/cloud/pendantV2/pairBook.ts';
import type { PairStore, Snapshot, Scope } from '../src/cloud/pendantV2/pairStore.ts';

class MemoryPairs implements PairStore {
  readonly #data = new Map<string, Snapshot>();

  async read(scope: Scope) {
    return structuredClone(this.#data.get(scope.side + '/' + scope.partition) ?? null);
  }

  async commit(scope: Scope, next: Snapshot) {
    const key = scope.side + '/' + scope.partition;
    const revision = this.#data.get(key)?.revision ?? 0;
    if (next.revision !== revision + 1) throw new Error('stale transaction');
    this.#data.set(key, structuredClone(next));
  }
}

const day = 86400000;
const local = await generate();
const peer = { pub: (await generate()).pub, h: new Uint8Array(32), name:'shop', kind:2 as const };
const id = Array.from((await digest(peer.pub)).slice(0,8), b => b.toString(16).padStart(2,'0')).join('');
function harness(side: 'pc' | 'phone' = 'pc') {
  const store = new MemoryPairs();
  let account: string | null = 'alice';
  const open = (db: PairStore = store) => new PairBook(db, side, () => account);
  return { store, open, switchTo: (user: string | null) => { account = user; } };
}

it('partitions by account and role, retaining copies across logout without sharing buffers',async()=>{
  const {store,open,switchTo}=harness();
  const pc=open();
  expect(await pc.load(0)).toBeNull();
  await pc.create(local);
  const saved=await pc.pair(peer,1);
  expect(saved).toMatchObject({id,n:1,state:'pending',createdAt:1,lastUsedAt:1});
  saved.h.fill(9);
  const confirmed=await pc.confirm(id,2);
  expect(confirmed.h).toEqual(peer.h);
  expect(confirmed.state).toBe('confirmed');
  switchTo(null);
  await expect(pc.load(3)).rejects.toThrow();
  switchTo('bob');
  expect(await open().load(3)).toBeNull();
  switchTo('alice');
  expect(await new PairBook(store,'phone',()=> 'alice').load(3)).toBeNull();
  expect((await open().load(3))?.peers).toEqual([confirmed]);
  await pc.remove(id);
  expect((await pc.load(3))?.peers).toEqual([]);
});

it('retains a pending entry through 10 seconds, cleans up on restart and never confirms a late ack',async()=>{
  const {open}=harness();
  const pc=open();
  await pc.create(local);
  await pc.pair(peer,0);
  expect((await open().load(10000))?.peers).toHaveLength(1);
  await expect(pc.confirm(id,10001)).rejects.toThrow();
  expect((await open().load(10001))?.peers).toEqual([]);
  await pc.pair(peer,11000);
  await pc.abort(id);
  expect((await pc.load(12000))?.peers).toEqual([]);
});

it('read-back precedes Hello, counters cannot rewind or skip, idle expiry follows last use',async()=>{
  const {open}=harness('phone');
  const app=open();
  await app.create(local);
  expect((await app.pair(peer,0)).state).toBe('confirmed');
  await app.abort(id);
  expect((await app.saveCounter(id,1,1)).n).toBe(1);
  expect((await app.saveCounter(id,2,day)).n).toBe(2);
  for(const n of [1,4,1.5,2**32])await expect(app.saveCounter(id,n,day)).rejects.toThrow();
  expect((await open().load(30*day))?.peers[0]?.n).toBe(2);
  expect((await open().load(31*day))?.peers).toEqual([]);
});

it('a PC session must advance exactly once from its own snapshot',async()=>{
  const {open}=harness();
  const pc=open();
  await pc.create(local);
  await pc.pair(peer,0);
  await pc.confirm(id,1);
  await expect(pc.saveCounter(id,1,2)).rejects.toThrow();
  expect((await pc.saveCounter(id,2,3)).n).toBe(2);
  await expect(open().saveCounter(id,2,4)).rejects.toThrow();
});

it('enforces capacity and rejects duplicate pairing or counter advance before confirmation',async()=>{
  const {open}=harness();
  const pc=open();
  await expect(pc.pair(peer,0)).rejects.toThrow();
  await pc.create(local);
  await expect(pc.create(local)).rejects.toThrow();
  await pc.pair(peer,0);
  await expect(pc.pair(peer,1)).rejects.toThrow();
  await expect(pc.saveCounter(id,2,2)).rejects.toThrow();
  await pc.confirm(id,2);
  for (let i=1;i<4;i++) await pc.pair({...peer,pub:(await generate()).pub},3);
  await expect(pc.pair({...peer,pub:(await generate()).pub},4)).rejects.toThrow();
  await expect(pc.confirm(id,4)).rejects.toThrow();
});

it.each(['before','after','null','corrupt','logout'])('never reports a successful write on %s failure',async fault=>{
  const {open,store,switchTo}=harness();
  await open().create(local);
  let written=false;
  const db:PairStore={
    async read(scope){
      const result=await store.read(scope);
      if(written && fault==='null')return null;
      if(written && fault==='corrupt')result?.peers[0]?.h.fill(9);
      return result;
    },
    async commit(scope,next){
      if(fault==='before')throw new Error('crash');
      await store.commit(scope,next);
      written=true;
      if(fault==='after')throw new Error('crash');
      if(fault==='logout')switchTo(null);
    },
  };
  await expect(open(db).pair(peer,0)).rejects.toThrow();
  switchTo('alice');
  expect((await open().load(1))?.peers.length).toBe(fault==='before'?0:1);
  expect((await open().load(10001))?.peers).toEqual([]);
});

it('rejects missing peers, malformed material and account changes across a pending read', async()=>{
  const {open, switchTo}=harness();
  const pc=open();
  await pc.create(local);
  await expect(pc.confirm(id, 0)).rejects.toThrow('missing pairing');
  await expect(pc.pair({...peer,h:new Uint8Array(1)},0)).rejects.toThrow('invalid pair');
  const pending=pc.load(0);
  switchTo('bob');
  await expect(pending).rejects.toThrow('account changed');
});

it('detects a read-back with the right public point but a different private key', async()=>{
  const {open,store}=harness();
  const other=await generate();
  const db:PairStore={
    read:async scope=>{
      const data=await store.read(scope);
      if(data)data.local.key=other.key;
      return data;
    },
    commit:(scope,next)=>store.commit(scope,next),
  };
  await expect(open(db).create(local)).rejects.toThrow('read-back failed');
  expect(await open(db).load(0)).toBeNull();
});

it('treats absent, null and wrong-type keys as unpaired and rejects stale transactions',async()=>{
  const {store,open}=harness();
  await open().create(local);
  const scope={partition:'pendant:alice',side:'pc'} as const;
  const state=await store.read(scope);
  if(!state)throw new Error();
  await expect(store.commit(scope,state)).rejects.toThrow();
  for (const key of [null,undefined,{},await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt'])]) {
    const bad = { ...state, local:{...state.local,key} } as Snapshot;
    const db:PairStore={read:async()=>bad,commit:async()=>{throw new Error();}};
    expect(await open(db).load(1)).toBeNull();
  }
});
