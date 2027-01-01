import { digest } from './crypto.ts';
import { usable, verified, type Local, type PairStore, type Peer, type Scope, type Snapshot } from './pairStore.ts';

const IDLE = 30 * 86400000;
const ACK = 10000;

function current(data: Snapshot, id: string) {
  const peer = data.peers.find(p => p.id === id);
  if (!peer) throw new Error('missing pairing');
  return peer;
}

// Account-scoped browser contract. No timers, sockets, persistent backend or
// permissions. The caller supplies the clock and runs load on each startup.
export class PairBook {
  readonly #store: PairStore;
  readonly #side: Scope['side'];
  readonly #account: () => string | null;

  constructor(store: PairStore, side: Scope['side'], account: () => string | null) {
    this.#store = store;
    this.#side = side;
    this.#account = account;
  }

  #scope(): Scope {
    const user = this.#account();
    if (!user) throw new Error('signed out');
    return { partition: ('pendant:' + user) as Scope['partition'], side: this.#side };
  }

  #check(scope: Scope) {
    if (this.#scope().partition !== scope.partition) throw new Error('account changed');
  }

  async #save(scope: Scope, data: Snapshot) {
    this.#check(scope);
    const next = { ...data, revision: data.revision + 1 };
    await this.#store.commit(scope, next);
    this.#check(scope);
    const actual = await this.#store.read(scope);
    if (!await verified(next, actual)) throw new Error('read-back failed');
    this.#check(scope);
    return next;
  }

  async #read(scope: Scope) {
    const snapshot = await this.#store.read(scope);
    this.#check(scope);
    if (!snapshot) throw new Error('unpaired');
    return snapshot;
  }

  async create(local: Local) {
    const scope = this.#scope();
    if (await this.#store.read(scope)) throw new Error('already initialized');
    await this.#save(scope, { revision: 0, local: { key: local.key, pub: local.pub.slice() }, peers: [] });
  }

  async load(now: number) {
    const scope = this.#scope();
    const data = await this.#store.read(scope);
    if (!data || !await usable(data.local)) return null;
    this.#check(scope);
    const peers = data.peers.filter(p => p.state === 'pending'
      ? now - p.createdAt <= ACK : now - p.lastUsedAt < IDLE);
    if (peers.length === data.peers.length) return data;
    return this.#save(scope, { ...data, peers });
  }

  async pair(input: Peer, now: number) {
    const scope = this.#scope();
    const { pub, h, name, kind } = structuredClone(input);
    if (pub.length !== 65 || pub[0] !== 4 || h.length !== 32) throw new Error('invalid pair');
    const hash = await digest(pub);
    const id = Array.from(hash.subarray(0,8), b => b.toString(16).padStart(2,'0')).join('');
    const data = await this.#read(scope);
    if (scope.side === 'pc' && data.peers.length >= 4) throw new Error('full');
    if (data.peers.some(p => p.id === id)) throw new Error('duplicate pair');
    const state = scope.side === 'pc' ? 'pending' : 'confirmed';
    data.peers.push({ ...(input.computerApproved?{computerApproved:true as const}:{}), id, name, kind, pub, h, state, n: 1, createdAt: now, lastUsedAt: now });
    return current(await this.#save(scope, data), id);
  }

  async confirm(id: string, now: number) {
    const scope = this.#scope();
    const data = await this.#read(scope);
    const p = current(data,id);
    if (p.state !== 'pending' || now - p.createdAt > ACK) throw new Error('unexpected ack');
    p.state = 'confirmed';
    return current(await this.#save(scope, data), id);
  }

  async saveCounter(id: string, n: number, now: number) {
    const scope = this.#scope();
    const data = await this.#read(scope);
    const p = current(data,id);
    if (p.state !== 'confirmed' || !Number.isInteger(n) || n > 0xffffffff ||
      (scope.side==='pc' ? n!==p.n+1 : n<p.n || n>p.n+1) ||
      now - p.lastUsedAt >= IDLE) throw new Error('invalid advance');
    p.n = n;
    p.lastUsedAt = now;
    return current(await this.#save(scope,data), id);
  }

  abort(id: string) { return this.#delete(id,true); }
  remove(id: string) { return this.#delete(id,false); }

  async #delete(id: string, pendingOnly: boolean) {
    const scope = this.#scope();
    const data = await this.#read(scope);
    const peers = data.peers.filter(p => p.id !== id || (pendingOnly && p.state !== 'pending'));
    if (peers.length !== data.peers.length) await this.#save(scope,{ ...data, peers });
  }
}
