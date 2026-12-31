import type { BootloaderLink, EventLog, PortSelector, SessionSnapshot, Transport } from '@synthetos/machine';
import type { BootloaderMark } from './bootloaderMark.ts';
import type { FlashEntryTrace } from './flashEntryTrace.ts';
import { BackupsWait } from './backupsWait.ts';
import { BOOTLOADER_ADVICE } from './bootloaderAdvice.ts';
import { bannerClears, identifiedVersion } from './markedConnect.ts';
import { fail, type FlashBegin, type FlashReply, type FlashServiceDeps, type FlashView } from './flashTypes.ts';
import { PostFlashLock } from './postFlashLock.ts';

interface ConnectGuard {
  guardConnect(port: PortSelector, transport: Transport): Promise<Transport | string>;
}

/** One private instance per flash service. Only this object retains and transfers a waiting bootloader link. */
export class FlashLifecycle {
  readonly deps: FlashServiceDeps;
  readonly post: PostFlashLock;
  id = 0;
  view: FlashView | null = null;
  begin: FlashBegin | null = null;
  port: PortSelector | null = null;
  board: { id: string | null; hv: number | null; fb: number | null; fv: number | null } | null = null;
  readonly saved: BackupsWait;
  cancelled = false;
  running = false;
  /** Ends a wait now (Cancel, Disconnect): Connect's banner wait, or recovery's wait for the bootloader. */
  stopWait: (() => void) | null = null;
  /** Settles when the guarded Connect or the run in progress has ended (Disconnect waits for it). */
  settled: Promise<unknown> = Promise.resolve();
  /** The bootloader link's bytes for the last run, from the moment it asked for the bootloader. */
  transcript: EventLog | null = null;
  entryTrace: FlashEntryTrace | null = null;
  #waitingLink: BootloaderLink | null = null;
  #keepaliveTimer: number | null = null;
  #keepalive: Promise<void> = Promise.resolve();

  constructor(deps: FlashServiceDeps) {
    this.deps = deps;
    this.saved = new BackupsWait(deps.clock, deps.postBackups);
    this.post = new PostFlashLock(deps);
  }

  set(patch: Partial<FlashView>): void {
    if (this.view === null) return;
    this.view = { ...this.view, ...patch };
    this.deps.onChange();
  }

  retainBootloader(link: BootloaderLink): void {
    this.#waitingLink = link;
    const schedule = (): void => {
      this.#keepaliveTimer = this.deps.clock.setTimeout(() => {
        this.#keepaliveTimer = null;
        this.#keepalive = (async () => {
          try { if (!(await link.checkBootloader())) throw new Error('The bootloader stopped answering.'); }
          catch { if (this.#waitingLink === link) { this.#waitingLink = null; this.set({ message: BOOTLOADER_ADVICE }); } await link.close(); }
          if (this.#waitingLink === link) schedule();
        })();
      }, 250);
    };
    schedule();
  }

  async takeBootloader(): Promise<BootloaderLink | null> {
    const link = this.#waitingLink;
    this.#waitingLink = null;
    if (this.#keepaliveTimer !== null) this.deps.clock.clearTimeout(this.#keepaliveTimer);
    this.#keepaliveTimer = null;
    await this.#keepalive;
    return link !== null && !link.closed ? link : null;
  }

  /** Hands the port to the normal session after a live banner; clears the mark only when that banner clears it. */
  async handoff(link: BootloaderLink, mark: BootloaderMark, finishPrecheck = false): Promise<Transport> {
    if (bannerClears(mark, link.firmwareBanner)) {
      await this.deps.marks.clear(mark);
      this.set({ marked: false });
    }
    return finishPrecheck ? link.finishReadyPrecheck() : link.applicationTransport();
  }

  async connect(guard: ConnectGuard, port: PortSelector, verified?: Transport): Promise<FlashReply> {
    const raw = verified ?? await this.deps.source.request(port).catch(() => null);
    if (raw === null) return fail('The port is not available: is the board plugged in?');
    const inner = verified ?? await guard.guardConnect(port, raw);
    if (typeof inner === 'string') return fail(inner);
    await this.deps.approveTransport(port, inner);
    const outcome = await this.deps.session.connect(port, { unknown: 'update' });
    if (!outcome.ok) return fail(outcome.code === 'denied' ? outcome.decision.reason : outcome.reason);
    // The version check, once the board identified itself.
    const view = this.view;
    await new Promise<void>((resolve) => {
      const check = (s: SessionSnapshot): boolean => s.classification !== null || s.base === 'NOT_CONNECTED' || s.overlays.includes('LOST');
      if (check(this.deps.session.snapshot)) {
        resolve();
        return;
      }
      const unsubscribe = this.deps.session.subscribe((s) => {
        if (check(s)) {
          unsubscribe();
          resolve();
        }
      });
    });
    const snapshot = this.deps.session.snapshot;
    const check = view && identifiedVersion(view, snapshot);
    if (snapshot.overlays.includes('LOST') || snapshot.base === 'NOT_CONNECTED') return fail('The new firmware started, but Run lost the board while reconnecting.');
    if (check) this.set({ versionCheck: check, checkedEpoch: snapshot.epoch });
    return { ok: true };
  }
}
