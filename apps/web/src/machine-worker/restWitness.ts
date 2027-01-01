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

/** A port that has not closed by then counts as not closed. An ordinary close takes about 250 ms (webSerialTransport.ts). */
export const PORT_CLOSE_MS = 2000;

/**
 * An ordinary Disconnect ends the connection, not the rest: until then every step away from rest has retired the
 * proof. It goes with the machine lock, let go just before (an update keeps that one), and the other tabs keep what
 * they saw, unless the port does not close (SAFETY §4.3: an uncertain close requires W29).
 */
function disconnected(lock: LockState, s: SessionSnapshot): boolean {
  return lock.kind === 'none' && s.base === 'NOT_CONNECTED' && s.overlays.length === 0;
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

  #letGo(): string {
    this.#release?.();
    this.#release = undefined;
    const name = this.#name;
    this.#name = '';
    return name;
  }

  retire(): void { this.#revoke(this.#letGo()); }

  /** The other tabs keep the proof only if the port closes, in time. */
  async #quietIfClosed(name: string): Promise<void> {
    if (!name) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), PORT_CLOSE_MS); });
    const closed = await Promise.race([this.#options.session.portReleased?.() ?? false, late]);
    clearTimeout(timer);
    if (!closed) this.#revoke(name);
  }

  #revoke(name: string): void {
    if (!name) return;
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
    if (!name) return disconnected(lock, s) ? void this.#quietIfClosed(this.#letGo()) : this.retire();
    this.#letGo();
    this.#name = name;
    void locks.request(name, { ifAvailable: true }, grant =>
      grant && this.#name === name ? new Promise<void>(done => { this.#release = done; }) : Promise.resolve(),
    ).catch(() => undefined);
  }
}
