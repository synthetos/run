import { RecordsError, type RecordsClient } from '../../cloud/recordsClient.ts';
import type { CloudCache } from './cloudCache.ts';
import { NEWER_RECORD, RECORD_KINDS, refusal } from './recordReaders.ts';
import { queueSeedCleanup } from './seedCleanup.ts';
import { drainQueue, retryDelay, type QueueHooks, type SyncStatus } from './syncQueue.ts';

export const PAUSE_NOTICE = 'Account saves are paused. Pending edits stay in this browser. Run will retry automatically.';

export interface RunnerOptions {
  cache: CloudCache; client: RecordsClient; allowed(): boolean; hooks: QueueHooks;
  writesBlocked?(): boolean;
  readFailed?(value: boolean): void;
  status(status: SyncStatus): void; unavailable(status: 401 | 503): void; cleanup?(signal: AbortSignal): Promise<void>;
  setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void;
}
async function accountHeads(options: RunnerOptions, signal: AbortSignal) {
  const records = [];
  for (const kind of RECORD_KINDS) {
    if (signal.aborted || !options.allowed()) return;
    const page = await options.client.list(kind, signal);
    if (signal.aborted) return;
    for (const record of page) {
      const issue = refusal(kind, record.content);
      if (issue === null || issue === NEWER_RECORD) records.push(record);
      if (issue !== null) options.hooks.notice(issue);
    }
  }
  return records;
}

// A failed background read must not lift a quota or file refusal. Expiry
// still belongs to the account boundary, even while writes are blocked.
function keepWriteBlock(options: RunnerOptions, error: unknown): boolean {
  options.readFailed?.(true);
  return !!options.writesBlocked?.() && !(error instanceof RecordsError && error.status === 401);
}

/** Serial network lifetime, shared by all four record kinds and project file operations. */
export function syncRunner(options: RunnerOptions) {
  let stopped = false; let busy = false; let paused = false; let refresh = true; let attempt = 0;
  let waitingForWrites = false; let requested = false; let loaded = false;
  let timer: unknown; let abort: AbortController | null = null;
  function schedule(): void {
    options.clearTimeout(timer);
    timer = options.setTimeout(() => { timer = undefined; void run(); }, retryDelay(attempt++));
  }
  async function read(signal: AbortSignal): Promise<void> {
    const records = await accountHeads(options, signal);
    if (!records || stopped || signal.aborted || !options.allowed()) return;
    options.readFailed?.(false);
    options.cache.records = records; queueSeedCleanup(options.cache); refresh = false; loaded = true;
    const saved = options.hooks.persist();
    if (typeof saved !== 'boolean') await saved;
    if (!stopped && !signal.aborted) options.hooks.change();
  }
  const cancelled = () => stopped || abort?.signal.aborted === true;
  const idle = () => !stopped && !busy && !paused && !waitingForWrites && options.allowed();
  function failed(error: unknown): void {
    if (cancelled()) return;
    if (refresh && keepWriteBlock(options, error)) { schedule(); return; }
    if (error instanceof RecordsError && error.writesPaused) {
      waitingForWrites = true;
      options.status('retry');
      options.hooks.notice(PAUSE_NOTICE);
      options.clearTimeout(timer);
      timer = options.setTimeout(() => { waitingForWrites = false; timer = undefined; void run(); }, 60_000);
      return;
    }
    if (loaded && refresh && error instanceof RecordsError && error.status === 503) {
      options.status('retry'); schedule(); return;
    }
    if (error instanceof RecordsError && (error.status === 401 || error.status === 503)) {
      stopped = true; options.unavailable(error.status); return;
    }
    if (error instanceof RecordsError && error.status === 413) options.status('quota');
    else { options.status('retry'); schedule(); }
  }
  function finished(): void {
    const interrupted = abort?.signal.aborted;
    busy = false; abort = null;
    if (interrupted && idle()) schedule();
    else if (requested && idle()) void run();
  }
  async function flush(signal: AbortSignal): Promise<SyncStatus> {
    for (;;) {
      const status = await drainQueue(options.cache, options.client, options.allowed, signal, options.hooks);
      if (cancelled() || status !== 'saved') return status;
      await options.cleanup?.(signal);
      if (cancelled() || !options.allowed()) return 'saving';
      if (options.cache.pending.length === 0) return 'saved';
      // wake() can arrive while cleanup is awaiting DELETE. Drain that work before reporting saved.
    }
  }
  async function run(): Promise<void> {
    if (!idle()) return;
    busy = true; abort = new AbortController();
    try {
      if (requested) { requested = false; refresh = true; }
      if (refresh) await read(abort.signal);
      if (cancelled() || refresh || options.writesBlocked?.()) return;
      const status = await flush(abort.signal);
      if (cancelled()) return;
      options.status(status);
      if (status === 'retry') schedule(); else attempt = 0;
    } catch (error) { failed(error); }
    finally { finished(); }
  }
  return {
    // A focus/session check and a running job both close the same sync gate.
    // Coalesce review opens during a write without dropping the next read.
    refresh() { requested = true; void run(); },
    wake() {
      if (!options.allowed()) { refresh = true; abort?.abort(); }
      else void run();
    },
    pause(value: boolean) { paused = value; if (value) abort?.abort(); },
    stop() { stopped = true; abort?.abort(); options.clearTimeout(timer); },
  };
}
