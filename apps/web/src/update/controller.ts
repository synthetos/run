/** Document-lifetime owner of the open update flow. All machine I/O stays in its dedicated worker. */
import { confirmFirmwareRestore } from './restoreConfirmation.ts';
import { signal } from '@preact/signals';
import type { PlannedChange, SettingValue } from '@synthetos/schema';
import { callMachineWorker } from '../machine-worker/call.ts';
import { RPC_VERSION, type MachineRequest, type SnapshotMessage, type FlashBackupsPost, type FlashCommand } from '../machine-worker/rpc.ts';
import { mountFirmware, type FirmwareHub } from '../live/firmwareHub.ts';
import { openDeviceSafety, memoryDeviceSafety, type DeviceSafetyStore } from '../live/deviceSafety.ts';
import { SettingsBackup, backupFileName, type BackupFile } from '../live/backup.ts';
import { SettingsApplier, type ApplyState } from '../live/settingsApply.ts';
import { LiveReadout } from '../live/readout.ts';
import { windowChooser } from '../live/portChooser.ts';
import { openConfirmedPort } from '../live/openPort.ts';
import { downloadTranscript } from '../live/transcriptDownload.ts';
import type { FirmwareHubView } from '../workspace/model.ts';
import { requireCompleteBackup } from '../firmware/backupGuard.ts';
import { finishedEpoch } from './finished.ts';
import { checklistTakesBackup } from './checklistBackup.ts';
import { RereadAfterRestore } from './rereadAfterRestore.ts';

export interface UpdateState {
  readonly message: SnapshotMessage | null;
  readonly hub: FirmwareHubView | null;
  readonly error: string | null;
  readonly bootloaderDisconnected: boolean;
  readonly connecting: boolean;
  readonly changes: readonly PlannedChange[];
  /** The complete backup taken for the checklist, and whether its own button saved a copy (C6 box 7 waits for it). */
  readonly checklistBackup: BackupFile | null;
  readonly checklistDownloaded: boolean;
  readonly apply: ApplyState;
  readonly mainsConfirmed: boolean;
  /** The session in which this page saw the update finish (finished.ts). */
  readonly doneEpoch: number | null;
}
export const initialUpdateState = (): UpdateState => ({ message: null, hub: null, error: null, bootloaderDisconnected: false, connecting: false, checklistBackup: null, checklistDownloaded: false, changes: [], apply: { kind: 'idle' }, mainsConfirmed: false, doneEpoch: null });

function identified({ snapshot }: SnapshotMessage): boolean {
  return !!snapshot.identity?.id && snapshot.base !== 'NOT_CONNECTED' && !snapshot.overlays.includes('LOST');
}

function samePhase(a: SnapshotMessage | null, b: SnapshotMessage | null): boolean {
  return a?.flash?.id === b?.flash?.id && a?.flash?.phase === b?.flash?.phase;
}

export class UpdateController {
  readonly state = signal<UpdateState>(initialUpdateState());
  hub: FirmwareHub | null = null;
  readonly #worker: Worker;
  readonly #backup = new SettingsBackup();
  #store!: DeviceSafetyStore;
  #readout!: LiveReadout;
  #applier!: SettingsApplier;
  #readSeq = 0;
  readonly #reread = new RereadAfterRestore(steps => this.#readout.reread(steps));
  #lastPhase: unknown;
  constructor(worker: Worker) { this.#worker = worker; }
  patch(patch: Partial<UpdateState>): void { this.state.value = { ...this.state.value, ...patch }; }
  call(request: MachineRequest) { return callMachineWorker(this.#worker, request); }
  async read(tokens: readonly string[]) {
    const r = await this.call({ v: RPC_VERSION, kind: 'read', tokens });
    return r.ok ? { ok: true as const } : { ok: false as const, message: r.message };
  }
  async flash(command: FlashCommand): Promise<string | null> {
    const send = async (): Promise<string | null> => {
      const r = await this.call({ v: RPC_VERSION, kind: 'flash', command });
      return r.ok ? null : r.message;
    };
    return command.op === 'restorePositionVerify' ? confirmFirmwareRestore(this.#store, send) : send();
  }
  #changed = (): void => {
    this.patch({ hub: this.hub?.view() ?? null });
  };
  async init(): Promise<void> {
    // A persistent store is required here: interrupted updates must survive closing the page.
    const store = await openDeviceSafety(indexedDB);
    this.#store = store;
    this.#readout = new LiveReadout({ read: tokens => this.read(tokens), drift: async () => undefined, resolveDrift: async () => undefined, store: memoryDeviceSafety(), now: () => new Date(), onChange: () => {
      if (this.#readout !== undefined && this.#lastPhase !== this.#readout.phase) {
        this.#lastPhase = this.#readout.phase;
        this.#readSeq++;
        this.#notifyHub();
      }
      this.#changed();
    } });
    // No second question: the checklist already saved a complete backup and asked for its download (C6 box 7). The
    // updater's own backup must be complete too, or nothing is written (firmware/backupGuard.ts, in the updater).
    this.hub = await mountFirmware({ store, requirePersistent: true, flash: c => this.flash(c), read: t => this.read(t), runBackup: () => this.runBackup(),
      boardSettings: () => this.#readout.settings, stageRestore: changes => this.patch({ changes }), reread: () => this.#readout.reread(), onChange: this.#changed });
    this.#applier = new SettingsApplier({ writeSetting: async (key, value, guard) => {
      const r = await this.call({ v: RPC_VERSION, kind: 'settingWrite', key, value, guard });
      return r.ok && r.kind === 'settingWrite' ? { ok: true, id: r.id } : { ok: false, message: r.ok ? 'No write result.' : r.message };
    }, backup: () => this.runBackup(), saveBackup: async file => { await this.hub!.record(file, 'before-apply'); return backupFileName(file.board.id, new Date(file.takenAt)); }, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>), onChange: apply => this.patch({ apply }) });
    const channel = new MessageChannel();
    channel.port1.onmessage = (event: MessageEvent<SnapshotMessage | FlashBackupsPost>) => {
      const post = event.data;
      if (post.kind === 'flashBackups') { this.hub?.onBackups(post); return; }
      if (post.kind !== 'snapshot') return;
      const prior = this.state.value.message;
      if (prior !== null && (prior.snapshot.epoch !== post.snapshot.epoch || post.snapshot.base === 'NOT_CONNECTED' || post.snapshot.overlays.includes('LOST'))) {
        this.patch({ changes: [], checklistBackup: null, checklistDownloaded: false });
        this.#reread.drop();
      }
      if (!samePhase(prior, post)) this.patch({ error: null });
      this.patch({ message: post, bootloaderDisconnected: this.state.value.bootloaderDisconnected && !identified(post),
        doneEpoch: finishedEpoch(prior, post, this.state.value.doneEpoch),
        ...(prior?.postFlash?.boardId !== post.postFlash?.boardId ? { mainsConfirmed: false } : {}) });
      this.#backup.onSnapshot(post.snapshot);
      this.#applier.onSnapshot(post.snapshot);
      this.#readout.onSnapshot(post.snapshot);
      this.#reread.onOverlays(post.snapshot.overlays);
      this.#notifyHub();
      this.#changed();
    };
    this.#worker.postMessage({ v: RPC_VERSION, kind: 'subscribe' }, [channel.port2]);
    this.#changed();
  }
  #notifyHub(): void {
    const m = this.state.value.message;
    const phase = this.#readout.phase.kind;
    if (m !== null) this.hub?.onSnapshot(m, phase === 'recorded' || phase === 'match' || phase === 'drift' || phase === 'noBoardId', this.#readSeq);
  }
  runBackup(): Promise<BackupFile> {
    return this.#backup.run({ read: t => this.read(t), now: () => new Date(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>), onProgress: () => this.#changed() });
  }
  async connect(): Promise<void> {
    const choice = windowChooser(); // Keep the chooser in the click's user gesture.
    this.patch({ connecting: true, error: null });
    const picked = await choice;
    try {
      if (!picked.ok) { this.patch({ error: picked.message }); return; }
      const result = await openConfirmedPort(r => this.call(r), picked.port, picked.confirm, false);
      if (!result.ok) this.patch({ error: result.message });
    } finally {
      if (picked.ok) picked.release?.();
      this.patch({ connecting: false });
    }
  }
  async disconnect(): Promise<void> {
    const message = this.state.value.message;
    if (message?.snapshot.base === 'NOT_CONNECTED' && message.flash?.bootloader) {
      // The flasher owns this link. Dismiss closes it without clearing its quarantine mark.
      this.patch({ bootloaderDisconnected: true });
      const error = await this.flash({ op: 'dismiss' });
      this.patch({ error: error ? 'The board is in its bootloader.' : null });
      return;
    }
    const r = await this.call({ v: RPC_VERSION, kind: 'close' });
    if (!r.ok) this.patch({ error: r.message });
  }
  /** Saves the checklist's backup as a file. Only its own button opens C6 box 7. */
  downloadBackup(file: BackupFile): void {
    downloadTranscript(document, JSON.stringify(file, null, 2), backupFileName(file.board.id, new Date(file.takenAt)), 'application/json');
    if (file === this.state.value.checklistBackup) this.patch({ checklistDownloaded: true });
  }
  async prepareChecklist(): Promise<void> {
    if (!checklistTakesBackup(this.state.value.message)) return;
    const epoch = this.state.value.message?.snapshot.epoch;
    const file = await this.runBackup();
    requireCompleteBackup(file, false);
    await this.hub!.record(file, 'manual');
    if (this.state.value.message?.snapshot.overlays.includes('LOST')) throw new Error('The connection was lost. Reconnect to back up the settings.');
    if (this.state.value.message?.snapshot.epoch !== epoch) throw new Error('The connection changed. Choose the release again.');
    this.patch({ checklistBackup: file, checklistDownloaded: false });
  }
  async applyRestore(): Promise<void> {
    const changes = this.state.value.changes;
    this.patch({ changes: [] });
    this.#reread.drop();
    const result = await this.#applier.apply(changes);
    this.#reread.ended(result, this.state.value.message?.snapshot.overlays ?? []);
  }
  async action(run: () => Promise<string | null>): Promise<void> {
    const before = this.state.value.message;
    let error: string | null;
    try { error = await run(); } catch (e) { error = e instanceof Error ? e.message : String(e); }
    if (samePhase(before, this.state.value.message)) this.patch({ error });
  }
  get settings(): Readonly<Record<string, SettingValue>> { return this.#readout.settings; }
}
