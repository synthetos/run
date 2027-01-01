import { REST_PROOF_MS, type BroadcastChannelLike } from '../machine-worker/stopChannel.ts';

/** Snapshot of rest locks from the same query as the controller locks.
 * Only the first poll observing a release decides its notice. */
export class ReleaseEvidence {
  readonly #seen = new Map<string, string>();
  readonly #quiet = new Map<string, string>();
  #generation = 0;

  constructor(channel?: BroadcastChannelLike | null) {
    channel?.addEventListener('message', ({ data }) => {
      const message = data as { kind?: unknown; name?: unknown } | null;
      if (message?.kind !== 'rest-revoked' || typeof message.name !== 'string') return;
      this.#generation++;
      for (const map of [this.#seen, this.#quiet]) {
        for (const [key, value] of map) if (value.split(':')[1] === message.name.split(':')[1]) map.delete(key);
      }
    });
  }

  get generation(): number { return this.#generation; }

  clear(): void {
    this.#seen.clear();
    this.#quiet.clear();
  }

  poll(held: readonly string[], released: readonly string[], ids: Map<string, string>, generation: number): boolean {
    if (generation !== this.#generation) this.clear();
    for (const name of released) {
      const witness = this.#seen.get(name);
      if (witness && current(witness)) this.#quiet.set(name, witness);
    }
    this.#seen.clear();
    for (const name of this.#quiet.keys()) if (!released.includes(name)) this.#quiet.delete(name);
    if (generation === this.#generation) for (const name of held) {
      const witness = ids.get('rest:' + name);
      if (witness) this.#seen.set(name, witness);
    }
    return released.length > 0 && released.every(name => this.#quiet.has(name));
  }
}

function current(witness: string): boolean {
  const age = Date.now() - Number(witness.split(':')[3]);
  return age >= 0 && age < REST_PROOF_MS;
}
