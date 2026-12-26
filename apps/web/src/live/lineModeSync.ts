/**
 * Phase 3 (H77): this browser's record that Run changed a board's line mode and has not put it back.
 * The worker is told once per link, as soon as the board is identified; the session's own state is
 * recorded as it changes (device-safety, never synced). With no pending record the board's rxm is left
 * exactly as found. Moved unchanged from live/mount.ts.
 */
import { callMachineWorker, type WorkerLike } from '../machine-worker/client.ts';
import { RPC_VERSION, type SnapshotMessage } from '../machine-worker/rpc.ts';
import { lineModeRecord, pendingLineMode } from '../workspace/jobUi.ts';
import type { DeviceSafetyStore } from './deviceSafety.ts';

export class LineModeSync {
  readonly #worker: WorkerLike | null;
  readonly #store: DeviceSafetyStore;
  #epoch = -1;
  #saved: string | null = null;

  constructor(worker: WorkerLike | null, store: DeviceSafetyStore) {
    this.#worker = worker;
    this.#store = store;
  }

  sync(message: SnapshotMessage): void {
    const worker = this.#worker;
    const s = message.snapshot;
    const id = s.identity?.id;
    if (worker === null || message.jobs !== true || id === undefined || s.classification?.mode !== 'full') return;
    const key = `rxm/${id}`;
    if (s.epoch !== this.#epoch) {
      this.#epoch = s.epoch;
      this.#saved = null;
      void this.#store.get(key).then(
        (v) => {
          void callMachineWorker(worker, { v: RPC_VERSION, kind: 'job', command: { op: 'lineModeMemory', epoch: s.epoch, remembered: pendingLineMode(v) } });
        },
        () => undefined,
      );
    }
    // Only once the worker has the record: an early snapshot (nothing decided yet) must not overwrite it.
    if (!s.rxm.memoryKnown) return;
    const record = lineModeRecord(s.rxm);
    const text = record === null ? null : `${key}=${record.from}/${record.pending}`;
    if (record !== null && this.#saved !== text) {
      this.#saved = text;
      void this.#store.set(key, record).catch(() => undefined);
    }
  }
}
