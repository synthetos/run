import { BootloaderLink, EventLog, LinkDeadline, type PortSelector, type SessionSnapshot, type Transport } from '@synthetos/machine';
import { X192A3 } from '@synthetos/flasher';
import { bootloaderHardwareVersions } from '../firmware/bootloaderHardware.ts';
import type { BootloaderMark } from './bootloaderMark.ts';
import { listenForBanner } from './bannerWait.ts';
import { BOOTLOADER_ADVICE, PORT_STUCK_ADVICE, connectFailure, withAdvice } from './bootloaderAdvice.ts';
import { bannerClears, versionCheckDue, viewAfterBanner } from './markedConnect.ts';
import { checkedTransport } from './checkedTransport.ts';
import { boardFacts, bootloaderView } from './flashViewFacts.ts';
import { avr109Check, firmwareAnswers, settleProbedMark } from './markProbe.ts';
import { fail, FIRMWARE_BANNER_MS, type FlashBegin, type FlashView, type FlashReply } from './flashTypes.ts';
import type { FlashLifecycle } from './flashLifecycle.ts';
import { flashTranscriptReport } from './flashEntryTrace.ts';

/** Connect, bootloader detection and the explicit Start firmware path. */
export abstract class FlashConnection {
  readonly #state: FlashLifecycle;
  /** A marked board whose firmware answered Connect's probe: the board id the session reads decides its mark. */
  #probed: BootloaderMark | null = null;

  protected constructor(state: FlashLifecycle) {
    this.#state = state;
    state.deps.session.subscribe((s) => this.#onSnapshot(s));
  }

  get view(): FlashView | null {
    const view = this.#state.view;
    return view?.phase === 'recovery'
      ? { ...view, canCancel: this.#state.stopWait !== null || !view.wrote }
      : view;
  }

  get busy(): boolean {
    return this.#state.running;
  }

  /**
   * The last run's flash transcript (`{t, dir, hex}` JSONL, `t` in ms since the run asked for the bootloader): every
   * byte the bootloader link wrote and received. Null before the first run or when it passed its bound.
   */
  flashTranscript(): { readonly jsonl: string; readonly events: number; readonly entryJson: string | null } | null {
    return flashTranscriptReport(this.#state.transcript, this.#state.entryTrace);
  }

  /**
   * Disconnect: 'free' when the flash service does not hold the port. While Run only waits (for a banner, or for the
   * bootloader in recovery) the wait ends first ('stopped'): the port and the lock are released and the mark stays.
   * 'busy' while an update runs that is not just waiting (it is never stopped there).
   */
  async freeForDisconnect(): Promise<'free' | 'stopped' | 'busy'> {
    if (!this.#state.running) return 'free';
    if (this.#state.stopWait === null) return 'busy';
    this.#state.stopWait();
    await this.#state.settled;
    return 'stopped';
  }

  disableUnfitted(key: string, dispatch: () => boolean): Promise<boolean> {
    return this.#state.post.disable(key, () => !this.#state.running && dispatch());
  }

  /** Reconnect the session after the update (again, when the first try found the board still booting). */
  async reconnect(): Promise<FlashReply> {
    const port = this.#state.port;
    if (port === null) return fail('No port to reconnect to.');
    if (this.#state.deps.session.snapshot.base !== 'NOT_CONNECTED') return fail('Already connected.');
    return this.#state.connect(this, port);
  }

  #onSnapshot(s: SessionSnapshot): void {
    if (s.base !== 'NOT_CONNECTED' && s.portSelector !== null && s.identity !== null) {
      this.#state.port = s.portSelector;
      this.#state.board = boardFacts(s);
      if (this.#state.view?.cancelled && !this.#state.view.marked) this.#state.view = null;
    }
    this.#settleProbe(s);
    // After a marked Connect whose update may have written: what the board reports, once it identified.
    const check = versionCheckDue(this.#state.view, s);
    if (check !== null) this.#state.set({ versionCheck: check, message: null, checkedEpoch: s.epoch });
    this.#state.post.observe(s);
  }

  /**
   * After a Connect whose firmware answered the probe: once the session read the board id, the mark clears when it
   * is that board's; another board keeps it and the view becomes the note about the marked board (as for a banner).
   */
  #settleProbe(s: SessionSnapshot): void {
    const mark = this.#probed;
    if (mark === null || s.base === 'NOT_CONNECTED' || s.identity === null) return;
    this.#probed = null;
    void settleProbedMark(this.#state.deps.marks, mark, s.identity.id).then(
      (cleared) => {
        this.#state.view = viewAfterBanner(this.#state.view, mark, cleared);
        this.#state.begin = null;
        this.#state.deps.onChange();
      },
      () => this.#state.set({ message: 'Run could not clear the board safety record. Connect again to retry.' }),
    );
  }

  /**
   * Every connection checks ESC/S before normal traffic. A marked board then gets the one line end (markProbe.ts):
   * a firmware that answers is connected; otherwise only a live banner proves it.
   */
  async guardConnect(port: PortSelector, inner: Transport, boardId?: string): Promise<Transport | string> {
    if (this.#state.running) return 'A firmware update is using the port.';
    let link: BootloaderLink | null = null;
    let marked = false;
    this.#state.running = true;
    this.#probed = null;
    let settle = (): void => undefined;
    this.#state.settled = new Promise<void>((resolve) => { settle = resolve; });
    try {
      const mark = await this.#state.deps.marks.find(port, boardId);
      marked = mark !== null;
      if (mark !== null) this.#restoreMark(mark, port);
      await this.closeBootloader();
      this.#state.transcript = new EventLog(this.#state.deps.clock.now());
      this.#state.entryTrace = null;
      link = new BootloaderLink(mark === null ? checkedTransport(port, inner, this.#state.deps.marks, boardId) : inner, this.#state.deps.clock, X192A3, this.#state.transcript);
      await link.openProbe(mark === null || mark.kind === 'detected');
      if (await avr109Check(link, marked)) {
        marked = true;
        const found = await this.#foundBootloader(link, mark, port, boardId);
        link = null;
        return found;
      }
      if (mark === null) {
        if (await this.#state.deps.marks.find(port, boardId)) throw new Error('The board was quarantined during the pre-check.');
        return await link.finishOrdinaryPrecheck();
      }
      if (await firmwareAnswers(link)) {
        // The firmware runs (markProbe.ts). The board id the session reads settles the mark (#onSnapshot).
        this.#probed = mark;
        return link.applicationTransport();
      }
      const stop = new Promise<void>((resolve) => { this.#state.stopWait = resolve; });
      const outcome = await listenForBanner(link, this.#state.deps.clock, (bannerWait) => this.#state.set({ bannerWait }), stop);
      this.#state.stopWait = null;
      if (outcome === 'heard') {
        // Firmware runs on this port. The board's own banner clears its mark; another board's keeps it (a note).
        const cleared = bannerClears(mark, link.firmwareBanner);
        const ready = await this.#state.handoff(link, mark, true);
        this.#state.view = viewAfterBanner(this.#state.view, mark, cleared);
        this.#state.begin = null;
        return ready;
      }
      return this.#refusal(await link.close(), marked, outcome === 'cancelled' ? 'Connect was cancelled. The board keeps its mark.' : BOOTLOADER_ADVICE);
    } catch (error) {
      const portOk = (await link?.close()) !== false && !(error instanceof LinkDeadline);
      return this.#refusal(portOk, marked, connectFailure(marked, error, link?.diagnostics.error));
    } finally {
      this.#state.stopWait = null;
      this.#state.running = false;
      settle();
      this.#state.deps.onChange();
    }
  }

  /** The AVR109 check found xboot: an unmarked board gets a 'detected' mark (Run wrote nothing); keep the port open. */
  async #foundBootloader(link: BootloaderLink, known: BootloaderMark | null, port: PortSelector, boardId?: string): Promise<string> {
    let mark = known;
    if (mark === null) {
      this.#state.port = port;
      this.#state.board = null;
      this.#state.begin = null;
      this.#state.view = bootloaderView(++this.#state.id, true);
      mark = { nonce: crypto.randomUUID(), kind: 'detected', port, boardId: boardId ?? null, recovery: { begin: null, view: this.#state.view }, wrote: false };
      await this.#state.deps.marks.put(mark);
    }
    this.#state.set({ recoveryOffered: this.#state.begin !== null, bootloader: { startAllowed: mark.kind === 'detected' }, message: 'The board is in its bootloader.' });
    this.#state.retainBootloader(link);
    return 'The board is in its bootloader.';
  }

  /**
   * Connect's refusal once it closed the port. A port call that passed its deadline (`portOk` false) leaves the port
   * stuck: only unplugging USB frees it, so that is the advice, on a marked board's view too.
   */
  #refusal(portOk: boolean, marked: boolean, otherwise: string): string {
    if (portOk) return otherwise;
    if (marked) this.#state.set({ message: PORT_STUCK_ADVICE });
    return PORT_STUCK_ADVICE;
  }

  async closeBootloader(): Promise<boolean> {
    const link = await this.#state.takeBootloader();
    return link === null ? true : link.close();
  }

  #restoreMark(mark: BootloaderMark, port: PortSelector): void {
    const saved = mark.recovery as { begin: FlashBegin | null; view: FlashView };
    this.#state.port = port;
    this.#state.begin = saved.begin !== null && this.#state.deps.authorizeBegin(saved.begin) === null ? saved.begin : null;
    this.#state.board = saved.view.board;
    // No message: the mark note says how the mark clears, and Connect's dialog says what to do (said once).
    const { elsewhere: _elsewhere, ...view } = saved.view;
    this.#state.view = { ...view, id: ++this.#state.id, phase: 'failed', recoveryOffered: this.#state.begin !== null, bootloader: { startAllowed: mark.kind === 'detected' }, message: null, marked: true, bannerWait: null, wrote: mark.wrote !== false };
    this.#state.deps.onChange();
  }

  /** Hardware is a user confirmation from the printed board version, never inferred from an AVR signature. */
  async bootloaderHardware(hv: number): Promise<FlashReply> {
    if (!this.#state.deps.enabled || this.#state.running || this.#state.port === null || this.#state.view?.bootloader === undefined || this.#state.begin !== null) return fail('No unidentified bootloader is waiting for an image.');
    try {
      const versions = bootloaderHardwareVersions(await this.#state.deps.releases());
      if (!versions.includes(hv)) return fail('There is no signed image for that hardware version.');
      const mark = await this.#state.deps.marks.find(this.#state.port);
      if (mark === null) return fail('Connect to the bootloader first.');
      const board = { id: null, hv, fb: null, fv: null };
      await this.#state.deps.marks.put({ ...mark, recovery: { begin: null, view: { ...this.#state.view, board } } });
      this.#state.board = board;
      this.#state.set({ board });
      return { ok: true };
    } catch { return fail('Run could not save the board safety record.'); }
  }

  /** User-click only. Failed-flash marks can never reach E. Persist quarantine before asking unknown firmware to start. */
  async startFirmware(): Promise<FlashReply> {
    const port = this.#state.port;
    if (port === null || this.#state.running || this.#state.deps.session.snapshot.base !== 'NOT_CONNECTED') return fail('No bootloader is waiting to start.');
    this.#state.running = true;
    let link: BootloaderLink | null = null;
    try {
      let mark = await this.#state.deps.marks.find(port);
      if (mark?.kind !== 'detected') return fail('This board needs recovery. Starting its firmware is not allowed.');
      link = await this.#state.takeBootloader();
      if (link === null) {
        const inner = await this.#state.deps.source.request(port);
        if (inner === null) return fail('The port is not available.');
        link = new BootloaderLink(inner, this.#state.deps.clock, X192A3);
        await link.openProbe(true);
      }
      const starts = await link.checkBootloader();
      if (starts) {
        mark = { ...mark, nonce: crypto.randomUUID(), kind: 'failed' };
        await this.#state.deps.marks.put(mark);
        this.#state.set({ bootloader: { startAllowed: false } });
        await link.startFirmware();
      }
      if (!(await link.waitForFirmwareBanner(FIRMWARE_BANNER_MS))) {
        mark = { ...mark, kind: 'failed' };
        await this.#state.deps.marks.put(mark);
        this.#state.set({ bootloader: { startAllowed: false }, message: withAdvice('No firmware banner arrived. Update the firmware to recover this board.') });
        await link.close();
        return fail(this.#state.view?.message ?? BOOTLOADER_ADVICE);
      }
      const transport = await this.#state.handoff(link, mark, !starts);
      link = null;
      this.#state.running = false;
      const reply = await this.#state.connect(this, port, transport);
      if (reply.ok) this.#state.view = null;
      return reply;
    } catch {
      await link?.close();
      return fail(BOOTLOADER_ADVICE);
    } finally { this.#state.running = false; this.#state.deps.onChange(); }
  }
}
