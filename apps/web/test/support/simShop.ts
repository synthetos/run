import { SimMachine } from './simMachine.ts';
import type { Timeline } from './timeline.ts';

type Channel = 'rt' | 'cmd' | 'bulk';

/** A tab name identifies one worker lifetime. Each board keeps executing after its tab dies. */
export class SimShop {
  readonly #sim: Timeline;
  readonly #owners = new Map<string, string>();
  readonly #machines = new Map<string, SimMachine>();
  readonly #closed = new Set<string>();
  readonly #channels = new Map<string, Channel[]>();

  constructor(sim: Timeline) { this.#sim = sim; }

  machine(id: string): SimMachine {
    const board = this.#machines.get(id) ?? new SimMachine(this.#sim, 'board:' + id, 1, {
      capacity: 4, owner: () => this.owner(id),
    });
    this.#machines.set(id, board);
    return board;
  }

  owner(machine: string): string | undefined { return this.#owners.get(machine); }

  claim(tab: string, machine: string, delay: number, done: (owned: boolean) => void): void {
    this.#sim.after(tab, delay, () => {
      const owner = this.owner(machine);
      if (owner !== undefined && owner !== tab) return done(false);
      this.#owners.set(machine, tab);
      done(true);
    }, 'event');
  }

  crash(tab: string): void {
    this.#closed.add(tab);
    this.#sim.kill(tab);
    this.#channels.delete(tab);
    for (const [id, owner] of this.#owners) if (owner === tab) this.#owners.delete(id);
  }

  channels(tab: string): readonly Channel[] { return this.#channels.get(tab) ?? []; }

  closeChannels(tab: string): void { this.#channels.delete(tab); }

  // Inject at the individual transfer call. Cleanup belongs to the caller.
  transfer(tab: string, failAt: Channel | null): (channel: Channel) => void {
    return channel => {
      if (channel === failAt || this.#closed.has(tab)) throw new Error('transfer failed');
      this.#channels.set(tab, [...this.channels(tab), channel]);
    };
  }
}
