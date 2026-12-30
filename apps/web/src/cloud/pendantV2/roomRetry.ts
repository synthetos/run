import { RoomOpenings } from './roomOpenings.ts';

export type Notify = (result: 'open' | 'local' | 'refused' | 'closed') => void;
type Dial = (notify: Notify) => () => void;

/** Per pairing in the worker. The dialer reports asynchronously and returns a synchronous close. */
export class RoomRetry {
  readonly #budget = new RoomOpenings();
  readonly #random: () => number;
  #room: 'standing' | 'session' = 'standing';
  #dial?: Dial;
  #close: (() => void) | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #since = 0;
  #generation = 0;
  #live = false;
  #active = false;

  constructor(random = Math.random) { this.#random = random; }

  start(room: 'standing' | 'session', dial: Dial): void {
    this.stop();
    this.#active = true;
    this.#dial = dial;
    this.#room = room;
    this.wake();
  }

  stop(): void {
    this.#active = false;
    this.#cancel();
  }

  wake(): void {
    if (!this.#active || this.#live) return;
    this.#since = performance.now();
    this.#cancel();
    this.#attempt();
  }

  #cancel(): void {
    this.#generation++;
    clearTimeout(this.#timer);
    this.#live = false;
    const close = this.#close;
    this.#close = undefined;
    close?.();
  }

  #attempt(): void {
    const wait = this.#budget.wait(performance.now());
    if (wait > 0) {
      this.#timer = setTimeout(() => this.#attempt(), Math.ceil(wait));
      return;
    }
    const token = this.#generation;
    const notify: Notify = (result) => {
      if (token !== this.#generation) return;
      const now = performance.now();
      if (!this.#live && (result === 'open' || result === 'refused')) this.#budget.reserve(this.#room, now);
      if (result === 'open') {
        clearTimeout(this.#timer);
        this.#live = true;
        return;
      }
      if (this.#live) this.#since = now;
      this.#cancel();
      const step = now - this.#since < 60_000 ? 1000 : 5000;
      this.#timer = setTimeout(() => this.#attempt(), step * (0.75 + this.#random() / 2));
    };
    this.#timer = setTimeout(() => notify('local'), 2000);
    try {
      this.#close = this.#dial!(notify);
    } catch {
      notify('local');
    }
  }
}
