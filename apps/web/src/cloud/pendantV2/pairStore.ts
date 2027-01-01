import { agree, type Bytes, generate } from './crypto.ts';

export type Local = Awaited<ReturnType<typeof generate>>;
export type Scope = { partition: `pendant:${string}`; side: 'pc' | 'phone' };
export type Peer = {
  pub: Bytes;
  h: Bytes;
  name: string;
  kind: 1 | 2 | 3;
  computerApproved?: true;
};
export type Pair = Peer & {
  id: string;
  n: number;
  state: 'pending' | 'confirmed';
  createdAt: number;
  lastUsedAt: number;
};
export type Snapshot = { revision: number; local: Local; peers: Pair[] };

// A read opens a fresh transaction. Commit compares revision inside the write
// transaction and resolves only on completion, never on a single put's success.
export interface PairStore {
  read(scope: Scope): Promise<Snapshot | null>;
  commit(scope: Scope, next: Snapshot): Promise<void>;
}

export async function usable(local: Local) {
  const scratch: Bytes[] = [];
  try {
    if (local.key.type !== 'private' || local.key.extractable) return false;
    // Exercise the stored handle against an ephemeral peer. A working but
    // unrelated handle must not silently replace this account's identity.
    const probe = await generate();
    const left = await agree(local.key, probe.pub);
    scratch.push(left);
    const right = await agree(probe.key, local.pub);
    scratch.push(right);
    return left.reduce((diff, byte, i) => diff | (byte ^ Number(right[i])), 0) === 0;
  } catch {
    return false;
  } finally {
    for (const bytes of scratch) bytes.fill(0);
  }
}

function equal(a: Bytes, b: Bytes) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function matches(a: Pair, b: Pair) {
  return a.id === b.id && a.n === b.n && a.name === b.name && a.kind === b.kind && a.computerApproved === b.computerApproved &&
    a.createdAt === b.createdAt && a.lastUsedAt === b.lastUsedAt && a.state === b.state &&
    equal(a.pub,b.pub) && equal(a.h,b.h);
}

export async function verified(next: Snapshot, actual: Snapshot | null) {
  return actual !== null && actual.revision === next.revision &&
    equal(actual.local.pub, next.local.pub) && actual.peers.length === next.peers.length &&
    actual.peers.every((p,i) => {
      const wanted = next.peers[i];
      return wanted && matches(p,wanted);
    }) && await usable(actual.local);
}
