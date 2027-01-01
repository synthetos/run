import { REST_PROOF_MS, type BroadcastChannelLike } from '../machine-worker/stopChannel.ts';

/** Snapshot of rest locks from the same query as the controller locks.
 * Only the first poll observing a release decides its notice. */
export class ReleaseEvidence {
  readonly #seen = new Map<string, string>();
  readonly #quiet = new Map<string, string>();
  /** Calm lines the person has read, by machine lock. The port can still turn out not to have closed (CF-1). */
  readonly #read = new Map<string, string>();
  #generation = 0;

  /** `onDoubt`: the rest behind a calm line that was read is taken back. */
  constructor(channel?: BroadcastChannelLike | null, onDoubt: (machine: string) => void = () => undefined) {
    channel?.addEventListener('message', ({ data }) => {
      const message = data as { kind?: unknown; name?: unknown } | null;
      if (message?.kind !== 'rest-revoked' || typeof message.name !== 'string') return;
      const revoked = message.name;
      this.#generation++;
      for (const map of [this.#seen, this.#quiet]) {
        for (const [key, value] of map) if (value.split(':')[1] === revoked.split(':')[1]) map.delete(key);
      }
      for (const [machine, witness] of this.#read) if (sameRest(witness, revoked)) {
        this.#read.delete(machine);
        onDoubt(machine);
      }
    });
  }

  get generation(): number { return this.#generation; }

  clear(): void {
    this.#seen.clear();
    this.#quiet.clear();
  }

  /** The person read the notice; `calm`: it was the calm line. */
  dismiss(calm: boolean): void {
    if (calm) for (const [machine, witness] of this.#quiet) this.#read.set(machine, witness);
    this.clear();
  }

  poll(held: readonly string[], released: readonly string[], ids: Map<string, string>, generation: number): boolean {
    if (generation !== this.#generation) this.clear();
    for (const name of released) {
      const witness = this.#seen.get(name);
      if (witness && current(witness)) this.#quiet.set(name, witness);
    }
    this.#seen.clear();
    for (const name of this.#quiet.keys()) if (!released.includes(name)) this.#quiet.delete(name);
    for (const name of held) this.#read.delete(name);
    if (generation === this.#generation) for (const name of held) {
      const witness = ids.get('rest:' + name);
      if (witness) this.#seen.set(name, witness);
    }
    return released.length > 0 && released.every(name => this.#quiet.has(name));
  }
}

/** The same connection of the same tab to the same board. Only the time of the proof moves on (restWitness.ts). */
function sameRest(a: string, b: string): boolean {
  const connection = (name: string): string => name.split(':').filter((_part, i) => i !== 3).join(':');
  return connection(a) === connection(b);
}

function current(witness: string): boolean {
  const age = Date.now() - Number(witness.split(':')[3]);
  return age >= 0 && age < REST_PROOF_MS;
}
