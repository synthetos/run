import { type LockManagerLike } from '../src/machine-worker/stopChannel.ts';

export class FakeLocks implements LockManagerLike {
  readonly held = new Map<string, () => void>();
  failQuery = false;
  request(name: string, _options: { readonly ifAvailable: true }, callback: (lock: unknown) => Promise<void>): Promise<void> {
    if (this.held.has(name)) return callback(null);
    let done!: () => void;
    const p = new Promise<void>((resolve) => (done = resolve));
    this.held.set(name, done);
    void callback({ name }).then(() => {
      this.held.delete(name);
      done();
    });
    return p;
  }
  query(): Promise<{ held: { name: string }[] }> {
    if (this.failQuery) return Promise.reject(new Error('no'));
    return Promise.resolve({ held: [...this.held.keys()].map((name) => ({ name })) });
  }
  /** The tab holding `name` is gone (crash or close). */
  drop(name: string): void {
    this.held.delete(name);
  }
}
