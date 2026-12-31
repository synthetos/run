import { cancelledUpdate } from './cancelledUpdate.ts';
import { stockBackupMissing, INCOMPLETE_STOCK_BACKUP } from './stockBackup.ts';
/**
 * The firmware update in `machine.worker` (SAFETY §4.8 as amended 2026-11-03,
 * H79-H88; WORKSPACE_FEATURES "Firmware update").
 *
 * The page asks; this service decides and does. In order:
 * 1. **Authorize** (packages/flasher authorize.ts): the `.hex` text the page
 *    passes is hashed and parsed here. A GitHub release is looked up in the
 *    release metadata THIS WORKER validated (see firmware-sources.md) and
 *    must be for the board's hardware version; an image for the simulated
 *    board is refused unless the port is the test kit's (`source.kind`
 *    `fake`); a firmware backup only goes back on its own board; custom
 *    firmware needs the user's explicit confirmation. The page must have
 *    saved the settings backup first.
 * 2. **Enter the bootloader** through the machine session's `flash` intent:
 *    the idle gate, `{"boot":1}`, the session closes its link.
 *    Recovery first looks at the port (entryLinks.ts): a bootloader that
 *    answers is used, a firmware that answers goes in through `{"boot":1}`;
 *    only a silent board gets the countdown, while the person presses Reset
 *    (or switches the board's power off and on) and run sends ESC and S.
 * 3. **Open the same port in bootloader role**, once the session's link has
 *    closed: the transport source is asked for the port the user confirmed at
 *    Connect (the same selector; never a new choice) and `BootloaderLink`
 *    opens it with a capability from the authorization. Everything that link
 *    writes and receives goes into the flash transcript (`flashTranscript`),
 *    and a bootloader that never answers is reported with what came back.
 * 4. **Flash** (packages/flasher flashRun.ts): backups (raw EEPROM, the whole
 *    application section) are posted to the page, and nothing is written
 *    until the page answers that it stored them (`backupsSaved`, with the
 *    image backup's SHA-256 as this worker computed it); then the stub page,
 *    the pages, the read-back, page 0, the CRC and the exit.
 * 5. **Reconnect** the session on the same port and check the version.
 * 6. **The post-flash lock** (H81, H82): jobs, jog and settings writes stay
 *    locked for that board until the live settings match the backup taken
 *    before the update (a restore, through the normal settings writes, is the
 *    only write allowed meanwhile, and only to the backup's values) and, when
 *    the update changed switch or homing settings, the switch check passed:
 *    every configured limit switch input was seen open and closed by this
 *    worker's own reads.
 *
 * Two tabs cannot flash at once: only the tab whose worker holds the port
 * can, and a flash in progress refuses a second (H88).
 */
import { EventLog, type BootloaderLink, type PortSelector } from '@synthetos/machine';
import { X192A3, XbootClient, authorizeFlash, planFlash, runFlash, type FlashAuthorization, type FlashOutcome } from '@synthetos/flasher';
import type { BootloaderMark, BootloaderMarks } from './bootloaderMark.ts';
import { BOOTLOADER_ADVICE, PORT_STUCK_ADVICE, withAdvice } from './bootloaderAdvice.ts';
import { FlashConnection } from './flashConnection.ts';
import { FlashLifecycle } from './flashLifecycle.ts';
import { FlashEntryTrace } from './flashEntryTrace.ts';
import { resolveFlashSource, flashSourceLabel } from './flashSource.ts';
import { fail, FIRMWARE_BANNER_MS, MAX_HEX_TEXT, type FlashBegin, type FlashView, type PostFlashView, type FlashServiceDeps, type FlashReply } from './flashTypes.ts';
import { boardFacts, endsWritten, startsWritten } from './flashViewFacts.ts';
import { enterBootloader } from './enterBootloader.ts';
import { entryLogDiagnosis } from './flashDiagnosis.ts';
import { SESSION_SETTLE_MS, openFlashLink, recoveryEntry, sessionSettled, type EntryDeps } from './entryLinks.ts';

export { type FlashBackupsMessage } from './backupsWait.ts';
export {
  MAX_HEX_TEXT, type FlashSourceRequest, type FlashBegin, type FlashPhaseView,
  type FlashView, type PostFlashPhase, type PostFlashView, type FlashServiceDeps, type FlashReply,
} from './flashTypes.ts';

/** Snapshot the selected board only after the role, feature and image gates pass. */
function flashPrecheck(state: FlashLifecycle, begin: FlashBegin): { port: PortSelector; board: NonNullable<FlashView['board']> } | string {
  const refused = state.deps.authorizeBegin(begin);
  if (refused !== null) return refused;
  if (!state.deps.enabled) return 'Firmware updates are not available on this site.';
  if (state.running) return 'A firmware update is already running.';
  if (typeof begin.hex !== 'string' || begin.hex.length === 0 || begin.hex.length > MAX_HEX_TEXT) return 'The image is empty or too large.';
  const snapshot = state.deps.session.snapshot;
  if (begin.recovery) {
    const { port, board } = state;
    if (port === null || board === null) return 'Recovery needs the port this page used for the board: connect to it first.';
    if (snapshot.base !== 'NOT_CONNECTED') return 'Disconnect before recovery.';
    return { port, board };
  }
  if (snapshot.base === 'NOT_CONNECTED' || snapshot.portSelector === null) return 'Connect the board first.';
  const gate = state.deps.session.flashDecision();
  if (!gate.allowed) return gate.reason;
  const board = boardFacts(snapshot);
  if (stockBackupMissing(board.fb, begin)) return INCOMPLETE_STOCK_BACKUP;
  return { port: snapshot.portSelector, board };
}

// Recovery of an already-written image keeps its original pending record. The image is on the board and checked by
// now, so a receipt that cannot be cleared stays (the next copy reads as incomplete) and the update carries on.
function initialMark(state: FlashLifecycle, port: PortSelector, begin: FlashBegin, recovery: boolean): BootloaderMark {
  return { nonce: crypto.randomUUID(), port, boardId: state.board?.id ?? null, recovery: { begin, view: state.view }, wrote: startsWritten(recovery, state.view) };
}

function cancelledBeforeWrite(mark: BootloaderMark, outcome: Extract<FlashOutcome, { ok: false }>, cancelled: boolean) {
  return !mark.wrote && !outcome.wrote && (outcome.code === 'cancelled' || (outcome.code === 'backup-not-saved' && cancelled));
}

async function finishReceipt(marks: BootloaderMarks, mark: BootloaderMark) {
  try { await marks.verified?.(mark); } catch { /* The receipt stays. */ }
}

// Earlier marks without backup metadata already reserved it on the page.
function restoreBeforeWrite(mark: BootloaderMark, begin: FlashBegin, sourceFb: number | null = null) {
  if (mark.wrote || !mark.boardId || !begin.baseline || !begin.backupAt) return undefined;
  return { sourceFb, boardId: mark.boardId, baseline: begin.baseline, backupId: `settings/${mark.boardId}/${begin.backupAt}`,
    at: begin.backupAt, unit: begin.backupUnit ?? null, sha256: begin.sha256 };
}

export class FlashService extends FlashConnection {
  readonly #state: FlashLifecycle;
  #auth: FlashAuthorization | null = null;
  #installed = new Map<string, { sha256: string; fb: number | null }>();

  constructor(deps: FlashServiceDeps) {
    const state = new FlashLifecycle(deps);
    super(state);
    this.#state = state;
  }

  /** The post-flash lock for the connected board, if any. */
  get postFlash(): PostFlashView | null {
    return this.#state.post.view;
  }

  /** The image this worker last flashed onto each board (the trust check reads it). */
  installed(boardId: string): { sha256: string; fb: number | null } | null {
    return this.#installed.get(boardId) ?? null;
  }

  /**
   * The lock decision for a request while a post-flash lock is active on the connected board: null when it may go
   * on, else why not. Stops are never locked (the host never routes them here).
   */
  lockReason(kind: 'motion' | 'job' | 'setting', setting?: { readonly key: string; readonly value: number }): string | null {
    if (this.#state.running) return 'A firmware update is in progress.';
    return this.#state.post.lockReason(kind, setting);
  }

  /** The page remembers a lock for this board (a reload after a flash): re-arm it. */
  restoreLock(boardId: string, baseline: Readonly<Record<string, number | string>>): void {
    this.#state.post.restoreLock(boardId, baseline);
  }

  async begin(b: FlashBegin): Promise<FlashReply> {
    const selected = flashPrecheck(this.#state, b);
    if (typeof selected === 'string') return fail(selected);
    const { port, board } = selected;
    const epoch = this.#state.deps.session.snapshot.epoch;
    const source = await resolveFlashSource(b.source, () => this.#state.deps.releases());
    if (source === null) return fail('That release is not in the GitHub release list this site validated.');
    const auth = await authorizeFlash({
      source,
      hexText: b.hex,
      sha256: b.sha256,
      board: { id: board.id, hv: board.hv, fb: board.fb },
      part: X192A3,
      settingsBackup: b.settingsBackup,
      simulatedPort: this.#state.deps.source.kind === 'fake',
    });
    if (!auth.ok) return fail(auth.message);
    const again = flashPrecheck(this.#state, b);
    if (typeof again === 'string' || epoch !== this.#state.deps.session.snapshot.epoch || again.board.id !== board.id) {
      auth.authorization.finish();
      return fail(typeof again === 'string' ? again : 'The connection changed.');
    }
    this.#auth?.finish();
    this.#auth = auth.authorization;
    // Retire a completed comparison only. An outstanding restore lock must survive.
    this.#state.post.dismiss();
    this.#state.begin = b;
    this.#state.port = port;
    this.#state.board = board;
    this.#state.cancelled = false;
    this.#state.running = true;
    const id = ++this.#state.id;
    const fb = source.kind === 'release' ? source.release.fb : source.kind === 'backup' ? source.fb : null;
    const label = flashSourceLabel(source);
    this.#state.view = {
      id,
      phase: b.recovery ? 'recovery' : 'entering',
      done: 0,
      of: 0,
      note: null,
      source: source.kind,
      target: { fb, label, sha256: auth.authorization.sha256 },
      boardId: board.id,
      board: Object.freeze({ ...board }),
      countdown: null,
      wrote: startsWritten(b.recovery, this.#state.view),
      message: null,
      recoveryOffered: false,
      versionCheck: null,
      result: null,
    };
    this.#state.deps.onChange();
    this.#state.settled = this.#run(id, b.recovery);
    return { ok: true };
  }

  /** The page stored the backups: `sha256` is the image backup's, as the page stored it. */
  backupsSaved(sha256: string): FlashReply {
    const refused = this.#state.saved.confirm(sha256);
    return refused === null ? { ok: true } : fail(refused);
  }

  /** Cancel: a wait at any time (the mark stays); an update only before the first page is written. */
  cancel(): FlashReply {
    if (this.#state.stopWait !== null) {
      this.#state.stopWait();
      return { ok: true };
    }
    if (!this.#state.running || this.#state.view?.cancelled) return fail('Nothing to cancel.');
    if (this.#state.view?.wrote === true || (this.#state.view?.phase === 'saving' && this.#state.view.canCancel === false)) return fail('Writing has started: it cannot be cancelled. Let it finish.');
    this.#state.cancelled = true;
    this.#state.set({ cancelling: true });
    this.#state.saved.drop(new Error('cancelled'));
    return { ok: true };
  }

  /** After a failure that left no application: try again through the reset window with the same image. */
  async recover(): Promise<FlashReply> {
    const b = this.#state.begin;
    if (b === null || this.#state.running) return fail('Nothing to recover.');
    return this.begin({ ...b, recovery: true });
  }

  /** The page read the settings after the update: compare them with the backup. */
  compare(): Promise<FlashReply> {
    const view = this.view;
    const verified = view?.result && view.boardId === this.postFlash?.boardId && view.versionCheck?.ok;
    return this.#state.post.compare(verified ? view.target.sha256 : undefined);
  }

  /** The user says every switch was pressed: allowed only when this worker saw each one open and closed. */
  switchCheckDone(): Promise<FlashReply> {
    return this.#state.post.switchCheckDone();
  }

  async dismiss(): Promise<FlashReply> {
    if (this.#state.running) return fail('The update is still running.');
    this.#state.running = true;
    let closed: boolean;
    try { closed = await this.closeBootloader(); } finally { this.#state.running = false; }
    if (!closed && this.#state.view) {
      const { bootloader: _link, ...view } = this.#state.view;
      this.#state.view = { ...view, recoveryOffered: false, message: PORT_STUCK_ADVICE };
    } else this.#state.view = null;
    this.#state.post.dismiss();
    this.#state.deps.onChange();
    return { ok: true };
  }

  async #run(id: number, recovery: boolean): Promise<void> {
    const auth = this.#auth as FlashAuthorization;
    const begin = this.#state.begin as FlashBegin;
    const port = this.#state.port as PortSelector;
    let link: BootloaderLink | null = null;
    this.#state.transcript = new EventLog(this.#state.deps.clock.now());
    this.#state.entryTrace = new FlashEntryTrace(id, recovery);
    try {
      const markSource = this.#state.board?.fb;
      const mark = initialMark(this.#state, port, begin, recovery);
      await this.#state.deps.marks.put(mark);
      this.#state.set({ marked: true });
      if (!recovery && this.#state.cancelled) {
        await this.#state.deps.session.disconnect();
        this.#finish(id, { phase: 'failed', cancelled: true, cancelling: false, restarting: false, message: null, recoveryOffered: false });
        return;
      }
      const entry = await this.#entryLink(id, auth, port, recovery);
      if (typeof entry === 'string') {
        this.#finish(id, { phase: 'failed', message: withAdvice(entry), recoveryOffered: true });
        return;
      }
      link = entry.link;
      const client = new XbootClient(link, this.#state.deps.clock, X192A3);
      const plan = planFlash(auth.image, null);
      const outcome: FlashOutcome = await runFlash(
        client,
        plan,
        {
          onProgress: (p) => {
            if (p.phase === 'exit') link?.armFirmwareBanner();
            if (p.phase === 'failed') return; // Publish failure with the final outcome, retaining the last progress.
            this.#state.set({ phase: p.phase === 'done' ? 'exit' : p.phase, done: p.done, of: p.of, note: p.note ?? null,
              ...(p.phase === 'write' ? { writePage: { done: p.done, of: p.of } } : {}) });
          },
          // The last step before the first page: the mark, then the view, say the flash was written. From here a
          // cancel is refused, so the view and the mark agree (a restored card reads the mark).
          backupsReady: async (backups) => {
            const interrupted = mark.wrote === true || !mark.boardId ||
              (await this.#state.deps.marks.unfinished?.(mark.boardId) ?? true);
            await this.#state.saved.save(id, this.#state.board, backups, { interrupted, cancelled: () => this.#state.cancelled });
            if (this.#state.cancelled) return;
            this.#state.set({ canCancel: false });
            await this.#state.deps.marks.put({ ...mark, wrote: true }, restoreBeforeWrite(mark, begin, markSource), true);
            this.#state.set({ wrote: true });
          },
          cancelled: () => this.#state.cancelled,
          beforeFirstWrite: () => this.#state.set({ wrote: true }),
        },
        { entryMs: entry.viaBoot ? 10_000 : 4000 },
      );
      if (!outcome.ok) {
        if (cancelledBeforeWrite(mark, outcome, this.#state.cancelled)) {
          this.#finish(id, await cancelledUpdate(this.#state, link, mark));
          return;
        }
        await link.close();
        link = null;
        const message = outcome.code === 'no-entry' ? `${outcome.message}. ${entryLogDiagnosis(this.#state.transcript)}` : outcome.message;
        this.#finish(id, { phase: 'failed', message: withAdvice(message), recoveryOffered: true, wrote: endsWritten(outcome.wrote, this.#state.view) });
        return;
      }
      await finishReceipt(this.#state.deps.marks, mark);
      auth.finish();
      this.#recordInstallation(auth, begin);
      this.#state.set({ phase: 'reconnecting', result: { written: outcome.written, unchanged: outcome.unchanged, resyncs: outcome.resyncs, crc: outcome.crc } });
      if (!(await link.waitForFirmwareBanner(FIRMWARE_BANNER_MS))) {
        await link.close();
        this.#finish(id, { phase: 'failed', message: BOOTLOADER_ADVICE, recoveryOffered: true });
        return;
      }
      const transport = await this.#state.handoff(link, mark);
      link = null;
      this.#state.running = false;
      const r = await this.#state.connect(this, port, transport);
      this.#state.set({ phase: 'done', message: r.ok ? null : r.message });
    } catch (error) {
      await link?.close().catch(() => undefined);
      this.#finish(id, { phase: 'failed', restarting: false, message: withAdvice(error instanceof Error ? error.message : String(error)), recoveryOffered: true });
    }
  }

  #recordInstallation(auth: FlashAuthorization, begin: FlashBegin): void {
    const boardId = this.#state.board?.id;
    if (boardId === null || boardId === undefined) return;
    this.#installed.set(boardId, { sha256: auth.sha256, fb: this.#state.view?.target.fb ?? null });
    if (begin.baseline !== null) this.#state.post.arm(boardId, begin.baseline, this.#state.board?.fb);
  }

  #finish(id: number, patch: Partial<FlashView>): void {
    if (this.#state.view?.id !== id) return;
    this.#state.running = false;
    this.#state.saved.drop();
    this.#state.set(patch);
  }

  /**
   * Steps 2 and 3: the board into its bootloader and the port open in bootloader role, or why not. `viaBoot`: entered
   * through `{"boot":1}` (xboot's long window). Recovery looks first (entryLinks.ts); while it only waits, Cancel and
   * Disconnect end the wait.
   */
  async #entryLink(id: number, auth: FlashAuthorization, port: PortSelector, recovery: boolean): Promise<{ readonly link: BootloaderLink; readonly viaBoot: boolean } | string> {
    const d: EntryDeps = { session: this.#state.deps.session, source: this.#state.deps.source, clock: this.#state.deps.clock, transcript: this.#state.transcript, ...(this.#state.entryTrace === null ? {} : { trace: this.#state.entryTrace }) };
    if (recovery) {
      let held: BootloaderLink | null = null;
      this.#state.stopWait = () => { this.#state.cancelled = true; void held?.close(); };
      this.#state.deps.onChange();
      const found = await recoveryEntry(d, auth, port, {
        waiting: () => this.#state.takeBootloader(),
        firmware: async (transport) => {
          this.#state.stopWait = null;
          this.#state.deps.onChange();
          // The board to recover, read before the session connects (a connected session updates #board).
          const before = this.#state.board;
          const want = before?.id ?? null;
          const reply = await this.#state.connect(this, port, transport);
          await sessionSettled(this.#state.deps.session, this.#state.deps.clock, SESSION_SETTLE_MS);
          this.#state.set({ phase: 'entering', countdown: null, note: null, versionCheck: null });
          const got = this.#state.deps.session.snapshot.identity?.id ?? null;
          if (reply.ok && (want === null || got === want)) return null;
          await this.#state.deps.session.disconnect();
          this.#state.board = before;
          return reply.ok ? `This is board ${got ?? 'unknown'}, not board ${want ?? 'unknown'}. Nothing was written. Connect board ${want ?? 'unknown'} to recover it.` : reply.message;
        },
        wait: { alive: () => this.#state.view?.id === id && !this.#state.cancelled, show: (patch) => {
          // A null countdown ends the wait. Publish the answer and its controls together.
          if (patch.countdown === null) this.#state.stopWait = null;
          this.#state.set(patch);
        }, holding: (link) => { held = link; } },
      }).finally(() => {
        this.#state.stopWait = null;
        this.#state.deps.onChange();
      });
      if (found !== 'firmware') return typeof found === 'string' ? found : { link: found, viaBoot: false };
    }
    if (this.#state.entryTrace !== null) this.#state.entryTrace.viaBoot = true;
    const entered = await enterBootloader(this.#state.deps.session);
    if (entered !== null) {
      await this.#state.deps.session.disconnect();
      return entered;
    }
    const link = await openFlashLink(d, auth, port);
    return link === null ? 'The port could not be opened in bootloader role.' : { link, viaBoot: true };
  }
}
