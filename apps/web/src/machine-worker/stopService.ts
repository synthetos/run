/**
 * The machine worker's side of cross-tab stop requests and the machine Web
 * Lock (ROADMAP P1-06; SAFETY §4.3; protocol in stopChannel.ts).
 *
 * - While the session has a port open, the worker holds the lock
 *   `synthetos-machine:<board id>` (`unidentified-<instance>` until the
 *   board has given its id). The lock goes with the worker: if the tab
 *   closes or crashes, the browser releases it and observer tabs show W29.
 *   If another tab already holds the same board's lock, this worker holds
 *   none and says so in `lock` (`contended`); only the holder answers for that board.
 * - Page stop requests on the channel are acted on at once (the
 *   session writes `!` in Phase 1) and acknowledged after
 *   the session call, well inside the 250 ms the requester waits. The worker
 *   runs on its own thread, so a busy loop in its tab's window does not
 *   delay this (T-S29, HIL-1.7).
 * - Anything that is not exactly a stop request is ignored and not
 *   answered. A worker with no port open answers nothing: it has no machine.
 */
import type { SessionSnapshot, StopSource } from '@synthetos/machine';
import { RestWitness } from './restWitness.ts';
import { MachineLock, type LockState } from './machineLock.ts';
import { machineLockName, parseStopRequest, type BroadcastChannelLike, type LockManagerLike, type StopAck, type StopRequest, STOP_ACK_TIMEOUT_MS } from './stopChannel.ts';
import { pressSource, tabClock } from './stopPress.ts';
import { PhoneWrites } from './pendant/phoneWrites.ts';
import { stopPort, type Install } from './pendant/stops.ts';
import { StopHistory } from './stopHistory.ts';

/** The parts of `MachineSession` the stop service uses. */
export interface StopSession {
  readonly snapshot: SessionSnapshot;
  beforeActuation?: () => void;
  subscribe(listener: () => void): unknown;
  stopWritten(intent: 'stopJob' | 'feedhold' | 'spindleOffNow', from?: StopSource): Promise<StopAck['accepted']>;
  /** False when the last port did not close. Without it a Disconnect is never quiet for the other tabs. */
  portReleased?(): Promise<boolean>;
}

export type { LockState } from './machineLock.ts';
export interface StopServiceOptions {
  readonly session: StopSession;
  readonly channel: BroadcastChannelLike | null;
  readonly locks: LockManagerLike | null;
  /** Unique to this worker (names an unidentified board's lock). */
  readonly instance: string;
  readonly onLock?: (state: LockState) => void;
  /**
   * The board a firmware update holds while the session has no link (SAFETY H88): the lock stays with this tab
   * while the board is in its bootloader, so no other tab takes it or shows W29 then. Null when none.
   */
  readonly flashing?: () => { readonly boardId: string | null } | null;
  /** This worker's tab token (ownerLock.ts), or null. */
  readonly owner?: string | null;
}

export class MachineStopService {
  readonly #history = new StopHistory();
  readonly #session: StopSession;
  readonly #channel: BroadcastChannelLike | null;
  readonly #lock: MachineLock;
  readonly #rest: RestWitness;
  readonly #port: string;
  readonly #writes:PhoneWrites;
  #phone?: ReturnType<typeof stopPort>;
  readonly #locks:LockManagerLike|null;
  attachPhone(port: MessagePort, control?:Pick<Install,'device'> & Omit<Install['options'],'lock'|'locks'>) {
    if(control && control.device!==this.#session) throw new Error('Mismatched control session');
    const install=control && {device:control.device,options:{...control,locks:this.#locks,lock:()=>this.lock}};
    this.#phone?.dispose();
    this.#phone = stopPort(port, {session:this.#session,lock:()=>this.machine,history:this.#history,writes:this.#writes},install);
    return this.#phone.sync();
  }
  constructor(options: StopServiceOptions) {
    this.#locks=options.locks;
    this.#session = options.session;
    this.#writes = new PhoneWrites(options.session);
    this.#channel = options.channel;
    this.#port = machineLockName(undefined, options.instance);
    this.#rest = new RestWitness(options);
    this.#lock = new MachineLock({ ...options, onLock: lock => {
      options.onLock?.(lock);
      this.#rest.update(lock);
      this.#phone?.control?.sync();
    } });
    this.#history.onNewStop = () => this.#phone?.raise();
    this.#session.beforeActuation = () => this.#rest.retire();
    this.#session.subscribe(() => { this.#rest.update(this.lock); void this.#phone?.sync(); });
    this.#channel?.addEventListener('message', event => this.#onMessage(event.data));
  }
  get lock(): LockState { return this.#lock.lock; }
  get machine(): string | null { return this.#lock.machine; }
  sync(): void { this.#lock.sync(); this.#rest.update(this.lock); }
  /** This worker's page is being closed or reloaded (pagePulse.ts). */
  pageLeaving(): void { this.#rest.pageLeaving(); }
  #write(request: StopRequest): Promise<StopAck['accepted']> {
    if (request.action === 'stopJob') return this.#session.stopWritten('stopJob', pressSource(request, tabClock()));
    return this.#session.stopWritten(request.action === 'pause' ? 'feedhold' : 'spindleOffNow');
  }
  #onMessage(data: unknown): void {
    const request = parseStopRequest(data);
    if (request === null) return;
    const target = this.machine;
    if (target === null) return;
    // A second open port acts too, but its receipt must never stand in for the holder.
    const machine = this.lock.kind === 'held' ? target : this.#port;
    const reply = this.#history.begin(request, machine, ack => this.#channel?.postMessage(ack));
    if (reply === null) return;
    const epoch = this.#session.snapshot.epoch;
    const phone=request.action==='pause' && /^p\.([0-9a-f]{16})\.[1-9]\d{0,9}$/.exec(request.id);
    const written = phone ? this.#writes.write(phone[1]!,'feedhold') : this.#write(request);
    // Do not wait for physical standstill. A hung write must still answer within the acknowledgement window.
    let answered = false;
    const timer = setTimeout(() => { answered = true; reply(false); }, STOP_ACK_TIMEOUT_MS - 50);
    void written.then(ok => {
      clearTimeout(timer);
      const s = this.#session.snapshot;
      const same = s.epoch === epoch && this.machine === target && !s.overlays.includes('LOST');
      if (!answered || (phone && ok === true && same)) reply(same ? ok : false);
    });
  }
}
