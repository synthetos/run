import { completeStockBackup, INCOMPLETE_STOCK_BACKUP } from '../machine-worker/stockBackup.ts';
import { backupTarget } from './backupTarget.ts';
/**
 * The firmware update, page side (SAFETY §4.8 as amended 2026-11-03;
 * WORKSPACE_FEATURES "Firmware update"). The machine worker decides and does
 * every step on the machine path (machine-worker/flashService.ts); this module
 * orders the page's part and keeps the records:
 *
 * 1. The settings backup, token by token (live/backup.ts), stored on this
 *    computer as "before update" and kept as the post-flash baseline. A board
 *    whose firmware cannot be read that way (no read allowlist) is flashed
 *    with the raw EEPROM read as its only settings copy, and the page says so.
 * 2. The pending-restore record (`flashRestorePending/<board>`, device-safety)
 *    BEFORE the flash starts, so a reload or a crash forces the settings check
 *    on the next connect (H81).
 * 3. The worker's `flashBackups`: the firmware image backup (the whole
 *    application section as HEX, with fb/fv and SHA-256) and the raw EEPROM,
 *    stored before the worker writes anything; then `backupsSaved`.
 * 4. After the reconnect: the installed-image record, the settings read
 *    (the readout), `compare`; a required restore through the normal settings
 *    write path; `compare` again; the switch check (reads of the input states
 *    while the user presses each switch); the pending record is cleared only
 *    when the worker's lock is clear.
 */
import { unfinishedWork } from './flashWork.ts';
import { X192A3, parseIntelHex, sha256Hex } from '@synthetos/flasher';
import { CHECK_BOARD } from '../machine-worker/settingGuard.ts';
import { planSettingsWrite, type PlannedChange, type SettingValue } from '@synthetos/schema';
import type { BackupFile } from '../live/backup.ts';
import type { DeviceSafetyStore } from '../live/deviceSafety.ts';
import type { FlashBackupsMessage, FlashSourceRequest } from '../machine-worker/flashService.ts';
import type { FlashCommand, SnapshotMessage } from '../machine-worker/rpc.ts';
import {
  installedKey,
  NOT_MILLIMETRES,
  pendingKey,
  recordId,
  settingsRecord,
  toBase64,
  trustKey,
  type BackupRepository,
  type FirmwareBackupRecord,
  type InstalledRecord,
  type PendingRestore,
  type TrustRecord,
} from './store.ts';

export type UpdaterStep =
  | { readonly kind: 'idle' }
  | { readonly kind: 'preparing'; readonly what: string }
  | { readonly kind: 'flashing' }
  | { readonly kind: 'failed'; readonly source?: 'compare'; readonly message: string };

export interface UpdateRequest {
  readonly source: FlashSourceRequest;
  readonly hex: string;
  /** Shown in the records (a release's file, a backup's date, the custom file's name). */
  readonly name: string;
}

export interface UpdaterDeps {
  readonly flash: (command: FlashCommand) => Promise<string | null>;
  /** The full settings backup, or null when this firmware cannot be read token by token. Throws on failure. */
  readonly settingsBackup: () => Promise<BackupFile | null>;
  /** Open page: offer the saved backup before boot entry. Cancel writes nothing. */
  readonly confirmBackup?: (file: BackupFile | null) => Promise<boolean>;
  readonly repo: BackupRepository;
  readonly store: DeviceSafetyStore;
  readonly now: () => Date;
  readonly onChange: () => void;
  /** Re-read the settings (the readout) after the update or a restore. */
  readonly reread: () => void;
  /** The board's settings as last read (the readout). */
  readonly boardSettings: () => Readonly<Record<string, SettingValue>>;
  /**
   * Stage the restore as pending changes: the user reviews and applies them in the Pending changes tray, with the
   * usual C5 (typed WRITE for the switch and homing keys) and the settings write path (SAFETY §4.6).
   */
  readonly stageRestore: (changes: readonly PlannedChange[]) => void;
  /** One read of the input states (in1..in8) through the worker's read path. */
  readonly readInputs: () => Promise<unknown>;
  readonly setInterval: (fn: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
}

/** The record kept while an update's settings check is open, with the units its baseline was read in. */
function pendingRestore(boardId: string, file: BackupFile, now: Date): PendingRestore {
  return { boardId, baseline: file.tokens, backupId: recordId('settings', boardId, file.takenAt), at: now.toISOString(), unit: file.units?.unit ?? null };
}

/**
 * The settings taken before the update, or why they cannot be restored. Same rule as restoring a stored backup:
 * only a baseline read in millimetres; unknown units are refused.
 */
function baselineOf(pending: PendingRestore | undefined, file: BackupFile | null): { readonly tokens: Readonly<Record<string, number | string>> } | string {
  const tokens = pending?.baseline ?? file?.tokens ?? null;
  if (tokens === null) return 'The backup taken before the update is not on this computer.';
  const unit = pending === undefined ? file?.units?.unit : pending.unit;
  return unit === 1 ? { tokens } : NOT_MILLIMETRES;
}

/**
 * An update enters through the bootloader (recovery, no settings backup) only for a board that is not connected and
 * was found in its bootloader with its hardware confirmed. A connected board gets the normal update, whatever
 * failed-update view the snapshot still carries (owner report 2026-11-20).
 */
export function recoveryEntry(m: SnapshotMessage | null): boolean {
  const flash = m?.flash ?? null;
  if (m?.snapshot.base !== 'NOT_CONNECTED' || flash?.bootloader === undefined) return false;
  return typeof flash.board?.hv === 'number';
}

async function reserveRestore(d: UpdaterDeps, boardId: string | null, file: BackupFile | null, sha256: string): Promise<boolean> {
  if (boardId === null) return true;
  const key = pendingKey(boardId);
  if (await d.store.get(key) !== undefined) return false;
  if (file !== null) await d.store.set(key, { ...pendingRestore(boardId, file, d.now()), sha256 });
  return true;
}

function pendingReason(message: SnapshotMessage | null): string {
  return message?.postFlash?.phase === 'switchCheck'
    ? 'Check your limit switches. The update changed the switch settings.'
    : 'Restore your settings first: the update changed them.';
}

// A rejected send (including a synchronous postMessage failure) never started
// the worker. Route it through the same reservation cleanup as a refusal.
async function begin(d: UpdaterDeps, command: Extract<FlashCommand, { op: 'begin' }>): Promise<string | null> {
  try { return await d.flash(command); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}

async function preflight(d: UpdaterDeps, message: SnapshotMessage, req: UpdateRequest, boardId: string | null) {
  if (boardId !== null && await d.store.get(pendingKey(boardId)) !== undefined) return pendingReason(message);
  const parsed = parseIntelHex(req.hex, X192A3);
  if (!parsed.ok) return `The image was refused: ${parsed.error.message}`;
  if (!recoveryEntry(message)) {
    const s = message.snapshot;
    if (unfinishedWork(s)) {
      return 'Something else is in progress: a move, a job or a settings write.';
    }
    const refusal = await d.flash({ op: 'checkFlash' });
    if (refusal) return refusal;
  }
  return { sha256: await sha256Hex(req.hex) };
}

async function collectBackup(d: UpdaterDeps, bootloader: boolean, initial: SnapshotMessage) {
  const file = bootloader ? null : await d.settingsBackup();
  if (file !== null) await d.repo.putSettings(settingsRecord(file, 'before-update'));
  const board = initial.snapshot.identity;
  if (!bootloader && board?.fb === 440.20) {
    if (!file || file.board.id !== board.id || file.board.fb !== board.fb || file.unanswered.length ||
        !completeStockBackup(file.tokens)) throw new Error(INCOMPLETE_STOCK_BACKUP);
    if (file.units.unit !== 1) throw new Error(NOT_MILLIMETRES);
  }
  if (d.confirmBackup && !await d.confirmBackup(file)) return undefined;
  return file;
}

export class FirmwareUpdater {
  readonly #d: UpdaterDeps;
  #step: UpdaterStep = { kind: 'idle' };
  #message: SnapshotMessage | null = null;
  #request: UpdateRequest | null = null;
  #baseline: BackupFile | null = null;
  #savedFor = -1;
  #installedFor = -1;
  #comparedEpoch = -1;
  #comparedReadAt = '';
  #lockEpoch = -1;
  #polling: unknown = null;
  /** Bumped whenever the records change (the hub reloads its lists). */
  revision = 0;

  constructor(deps: UpdaterDeps) {
    this.#d = deps;
  }

  get step(): UpdaterStep {
    return this.#step;
  }

  get pollingSwitches(): boolean {
    return this.#polling !== null;
  }

  #set(step: UpdaterStep): void {
    this.#step = step;
    this.#d.onChange();
  }

  /** Start an update. Resolves once the worker accepted it (or with why not). */
  async start(req: UpdateRequest): Promise<string | null> {
    if (this.#step.kind === 'preparing' || this.#step.kind === 'flashing') return 'An update is already in progress.';
    const initial = this.#message;
    if (initial === null) return this.#fail('Connect the board first.');
    const s = initial.snapshot;
    const bootloader = recoveryEntry(initial);
    if (s.base === 'NOT_CONNECTED' && !bootloader) return this.#fail('Connect the board first.');
    const boardId = typeof s.identity?.id === 'string' ? s.identity.id : null;
    try {
      this.#set({ kind: 'preparing', what: 'Checking the image' });
      const check = await preflight(this.#d, initial, req, boardId);
      if (typeof check === 'string') return this.#fail(check);
      const { sha256 } = check;
      if (s.epoch !== this.#message?.snapshot.epoch) return this.#fail('The connection changed.');
      this.#set({ kind: 'preparing', what: 'Backing up every setting' });
      const file = await collectBackup(this.#d, bootloader, initial);
      if (file === undefined) {
        this.#set({ kind: 'idle' });
        return null;
      }
      this.#baseline = file;
      if (s.epoch !== this.#message?.snapshot.epoch) return this.#fail('The connection changed.');
      if (!await reserveRestore(this.#d, boardId, file, sha256)) return this.#fail(pendingReason(this.#message));
      this.#request = req;
      this.#set({ kind: 'flashing' });
      const refused = await begin(this.#d, { op: 'begin', source: req.source, hex: req.hex, sha256, settingsBackup: file === null ? 'unreadable' : 'saved', baseline: file?.tokens ?? null, recovery: bootloader });
      if (refused !== null) {
        if (boardId !== null && file !== null) await this.#d.store.delete(pendingKey(boardId)).catch(() => undefined);
        return this.#fail(refused);
      }
      return null;
    } catch (e) {
      return this.#fail(e instanceof Error ? e.message : String(e));
    }
  }

  async #fail(message: string): Promise<string> {
    this.#set({ kind: 'failed', message });
    return message;
  }

  /** After a failure that left no application: the same image through the reset window. */
  async recover(): Promise<string | null> {
    this.#set({ kind: 'flashing' });
    return this.#d.flash({ op: 'recover' });
  }

  cancel(): Promise<string | null> {
    return this.#d.flash({ op: 'cancel' });
  }

  async dismiss(): Promise<void> {
    this.#stopPolling();
    await this.#d.flash({ op: 'dismiss' });
    this.#set({ kind: 'idle' });
  }

  /** The worker's backups: store them, then let it write. */
  async onBackups(b: FlashBackupsMessage): Promise<void> {
    if (b.id === this.#savedFor) return;
    this.#savedFor = b.id;
    try {
      const takenAt = this.#d.now().toISOString();
      const record: FirmwareBackupRecord = {
        id: recordId('firmware', b.boardId, takenAt),
        boardId: b.boardId,
        fb: b.fb,
        fv: b.fv,
        takenAt,
        sha256: await sha256Hex(b.hex),
        size: new TextEncoder().encode(b.hex).length,
        hex: b.hex,
        eeprom: toBase64(b.eeprom),
        crc: b.crc,
        trigger: 'before-update',
      };
      await this.#d.repo.putFirmware(record);
      this.revision++;
      await this.#d.flash({ op: 'backupsSaved', sha256: record.sha256 });
    } catch {
      // Nothing is written until the backups are saved: without the answer the worker leaves the bootloader untouched.
      await this.#d.flash({ op: 'cancel' });
    }
    this.#d.onChange();
  }

  /** Every snapshot from the worker. */
  onSnapshot(m: SnapshotMessage, readoutDone: boolean, readoutAt: string): void {
    this.#message = m;
    const s = m.snapshot;
    const flash = m.flash ?? null;
    if (this.#step.kind === 'flashing' && flash !== null && (flash.phase === 'failed' || flash.phase === 'done')) this.#set(flash.phase === 'failed' ? { kind: 'failed', message: flash.message ?? 'The update failed.' } : { kind: 'idle' });
    // The installed image, once the board answered with its new build.
    if (flash !== null && flash.phase === 'done' && flash.result !== null && flash.id !== this.#installedFor && flash.boardId !== null && this.#request !== null) {
      this.#installedFor = flash.id;
      const installed: InstalledRecord = { boardId: flash.boardId, sha256: flash.target.sha256, fb: flash.versionCheck?.reported ?? flash.target.fb, name: this.#request.name, source: flash.source, at: this.#d.now().toISOString() };
      void this.#d.store.set(installedKey(flash.boardId), installed);
      this.revision++;
    }
    // A board this browser left mid-update (a reload): re-arm the worker's lock once per link.
    const id = typeof s.identity?.id === 'string' ? s.identity.id : null;
    if (id !== null && s.epoch !== this.#lockEpoch && m.postFlash?.boardId !== id && m.flasher === true) {
      this.#lockEpoch = s.epoch;
      void this.#d.store.get(pendingKey(id)).then((v) => {
        const p = v as PendingRestore | undefined;
        if (p !== undefined) void this.#d.flash({ op: 'lock', boardId: id, baseline: p.baseline });
      });
    }
    const post = m.postFlash ?? null;
    if (post === null || post.boardId !== id) {
      this.#stopPolling();
      return;
    }
    // Compare once the settings were read after the update (and again after each restore's re-read).
    if ((post.phase === 'awaitingRead' || post.phase === 'restoreRequired') && readoutDone && (s.epoch !== this.#comparedEpoch || readoutAt !== this.#comparedReadAt)) {
      this.#comparedEpoch = s.epoch;
      this.#comparedReadAt = readoutAt;
      void this.#d.flash({ op: 'compare' }).then(error => {
        const latest = this.#message;
        if (latest?.snapshot.epoch !== s.epoch || this.#comparedReadAt !== readoutAt ||
            latest.postFlash?.boardId !== id || latest.postFlash.phase !== post.phase) return;
        if (error) this.#set({ kind: 'failed', source: 'compare', message: error });
        else if (this.#step.kind === 'failed' && this.#step.source === 'compare') this.#set({ kind: 'idle' });
      });
    }
    // The worker clears the matching attempt in the same transaction as its final check.
    if (post.phase !== 'switchCheck') this.#stopPolling();
  }

  /** The required restore: the backup's values for every setting that differs, staged for the settings write path. */
  async restore(): Promise<string | null> {
    const m = this.#message;
    const post = m?.postFlash ?? null;
    const dialect = m?.snapshot.classification?.dialectId ?? null;
    if (post === null || post.phase !== 'restoreRequired' || dialect === null) return 'There is nothing to restore.';
    const target = backupTarget(m);
    const pending = (await this.#d.store.get(pendingKey(post.boardId))) as PendingRestore | undefined;
    if (target !== backupTarget(this.#message)) return 'The connection changed.';
    const base = baselineOf(pending, this.#baseline);
    if (typeof base === 'string') return base;
    const baseline = base.tokens;
    const proposed = post.differences.map((d) => {
      const v = baseline[d.key];
      return { key: d.key, value: typeof v === 'number' ? v : d.backup };
    });
    const plan = planSettingsWrite(dialect, proposed, this.#d.boardSettings());
    if (!plan.ok) return `The restore was refused: ${plan.refused.map((r) => r.message).join('; ')}`;
    // The standalone updater opens C5 directly, without the Board review panel.
    if (plan.changes.some(c => typeof c.from !== 'number')) {
      this.#d.reread();
      return CHECK_BOARD;
    }
    this.#d.stageRestore(plan.changes);
    return null;
  }

  /** The switch check: read the input states every 300 ms while the user presses each switch. */
  startSwitchCheck(): void {
    if (this.#polling !== null) return;
    this.#polling = this.#d.setInterval(() => void this.#d.readInputs(), 300);
    this.#d.onChange();
  }

  async finishSwitchCheck(): Promise<string | null> {
    const refused = await this.#d.flash({ op: 'switchCheckDone' });
    if (refused === null) this.#stopPolling();
    return refused;
  }

  #stopPolling(): void {
    if (this.#polling === null) return;
    this.#d.clearInterval(this.#polling);
    this.#polling = null;
    this.#d.onChange();
  }

  // --- Trust (SAFETY H87) ----------------------------------------------------------------------------------------

  /** Trust the custom build this browser just flashed onto this board (C38). */
  async trustInstalled(boardId: string): Promise<string | null> {
    const installed = (await this.#d.store.get(installedKey(boardId))) as InstalledRecord | undefined;
    const s = this.#message?.snapshot;
    if (installed === undefined || installed.source !== 'custom') return 'Only custom firmware this browser flashed onto this board can be trusted.';
    if (s?.identity?.id !== boardId || typeof s.identity.fb !== 'number') return 'Connect the board first.';
    const dialect = s.classification?.dialectId;
    if (dialect !== 'tinyg-en' && dialect !== 'tinyg-440') return 'This build was not identified as TinyG firmware, so it cannot be trusted.';
    const record: TrustRecord = { boardId, sha256: installed.sha256, dialect, fb: s.identity.fb, fbs: s.identity.fbs ?? null, name: installed.name, trustedAt: this.#d.now().toISOString() };
    await this.#d.store.set(trustKey(boardId, installed.sha256), record);
    this.revision++;
    this.#d.onChange();
    return null;
  }

  async revokeTrust(boardId: string, sha256: string): Promise<void> {
    await this.#d.store.delete(trustKey(boardId, sha256));
    this.revision++;
    this.#d.onChange();
  }
}
