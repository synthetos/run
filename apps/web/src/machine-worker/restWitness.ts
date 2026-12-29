import { dialectById } from '@synthetos/protocol';
import type { SessionSnapshot } from '@synthetos/machine';
import type { StopServiceOptions } from './stopService.ts';
import type { LockState } from './machineLock.ts';
import { confirmedOff } from './outputState.ts';

export function confirmedRest(s: SessionSnapshot): boolean {
  const l = s.live;
  const capacity = dialectById('tinyg-en')!.limits.plannerBlocks;
  return confirmedOff(s) && s.base.startsWith('IDLE_') && s.motion === null && s.settingWrite === null
    && l.vel === 0 && l.hold === 0 && l.qr === capacity && ['idle','end','programStop'].includes(l.machineClass ?? '');
}

/** Only a matching Web Lock holder can establish rest. A channel message
 * can only revoke it (motion and tab close may fall in the same poll). */
export class RestWitness {
  #release: (() => void) | undefined;
  #rx: number | undefined;
  #at = 0;
  #name = '';
  readonly #options: StopServiceOptions;

  constructor(options: StopServiceOptions) { this.#options = options; }

  #sample(s: SessionSnapshot): number {
    if (this.#rx !== s.live.lastRxAt) {
      this.#rx = s.live.lastRxAt;
      if (Date.now() - this.#at >= 500) this.#at = Date.now();
    }
    return this.#at;
  }

  retire(): void {
    if (!this.#name) return;
    this.#release?.();
    this.#release = undefined;
    const name = this.#name;
    this.#name = '';
    try { this.#options.channel?.postMessage({ kind: 'rest-revoked', name }); }
    catch { /* A closed channel cannot delay any machine command. */ }
  }

  update(lock: LockState): void {
    const { session, owner, locks, channel, flashing } = this.#options;
    if (!owner || !locks || !channel) return;
    const s = session.snapshot;
    const at = this.#sample(s);
    const name = lock.kind === 'held' && !flashing?.() && s.identity?.id && confirmedRest(s)
      ? `synthetos_rest:${owner}:${s.epoch}:${at}:${lock.name}` : '';
    if (name === this.#name) return;
    if (!name) return this.retire();
    this.#release?.();
    this.#release = undefined;
    this.#name = name;
    void locks.request(name, { ifAvailable: true }, grant =>
      grant && this.#name === name ? new Promise<void>(done => { this.#release = done; }) : Promise.resolve(),
    ).catch(() => undefined);
  }
}
