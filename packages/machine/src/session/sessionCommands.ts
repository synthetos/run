/** Session commands, snapshot subscriptions and log access. */
import type { Decision } from '@synthetos/safety';
import type { PortSelector, TransportInfo } from '../transport.ts';
import type { InterruptedRecords } from './liveState.ts';
import type { SessionSnapshot } from './snapshot.ts';
import type { SessionEvent, SessionIntent, SessionState } from './types.ts';
import type { TranscriptReader, TranscriptExport } from './transcript.ts';

/** One line of the session log: bytes written (escaped) or a line received. */
export interface LogEntry {
  readonly t: number;
  readonly dir: 'tx' | 'rx' | 'note';
  readonly text: string;
}

export type ConnectOutcome =
  | { readonly ok: true; readonly info: TransportInfo }
  | { readonly ok: false; readonly code: 'denied'; readonly decision: Extract<Decision, { readonly allowed: false }> }
  | { readonly ok: false; readonly code: 'unavailable' | 'open-failed'; readonly reason: string };

export abstract class SessionCommands {
  abstract get state(): SessionState;
  abstract get snapshot(): SessionSnapshot;
  abstract readonly transcript: TranscriptReader;
  protected abstract dispatch(event: SessionEvent): void;
  protected abstract decide(request: SessionIntent): Decision;

  readonly #listeners = new Set<(snapshot: SessionSnapshot) => void>();
  readonly #log: LogEntry[] = [];

  /** Calls `listener` with every new snapshot. Returns the unsubscribe function. */
  subscribe(listener: (snapshot: SessionSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  protected notify(): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener(this.snapshot);
      } catch {
        // A listener's failure never reaches the machine path.
      }
    }
  }

  /**
   * The wire transcript (`{t, dir, hex}` JSONL) of the most recent link that
   * opened, including one that has since disconnected. Refused when no port
   * has opened yet, or when the transcript passed its bound (a partial one
   * would not replay).
   */
  exportTranscript(): TranscriptExport {
    return this.transcript.exportTranscript();
  }

  /** A copy of the TX/RX log, oldest first. */
  log(): readonly LogEntry[] {
    return this.#log.slice();
  }

  /**
   * Connect to the port the window chose. Resolves when the port is open
   * (the probe has started) or the attempt failed.
   */
  connect(port: PortSelector, options: { readonly expectedDeviceId?: string | null; readonly unknown?: boolean | 'update' } & InterruptedRecords = {}): Promise<ConnectOutcome> {
    const { interruptedHomes, interruptedJobs, previousBoards, settledBoards, zeroRecords } = options;
    const decision = this.decide({ intent: 'connect', port, expectedDeviceId: options.expectedDeviceId ?? null, unknown: options.unknown ?? false, interruptedHomes, interruptedJobs, previousBoards, settledBoards, zeroRecords });
    if (!decision.allowed) return Promise.resolve({ ok: false, code: 'denied', decision });
    const epoch = this.state.epoch;
    // Settles on the first snapshot that leaves PORT_REQUEST/OPENING for this epoch, or moves to another one.
    return new Promise((resolve) => {
      const unsubscribe = this.subscribe((s) => {
        if (s.epoch === epoch && (s.base === 'PORT_REQUEST' || s.base === 'OPENING')) return;
        unsubscribe();
        const state = this.state;
        if (state.epoch === epoch && state.portInfo !== null) {
          resolve({ ok: true, info: state.portInfo });
          return;
        }
        const failed = state.notices.connectFailed ?? { code: 'open-failed' as const, reason: 'the connection attempt was abandoned' };
        resolve({ ok: false, code: failed.code, reason: failed.reason });
      });
    });
  }

  ackFault(): Decision {
    return this.decide({ intent: 'ackFault' });
  }

  acknowledgeLost(): Decision {
    return this.decide({ intent: 'acknowledgeLost' });
  }

  /** The EN liveness probe (used by the watchdog, P1-04). */
  enq(): Decision {
    return this.decide({ intent: 'enq' });
  }

  /** Queue GETs of allowlisted tokens; values appear in `snapshot.values`. */
  read(tokens: readonly string[]): Decision {
    return this.decide({ intent: 'read', tokens: [...tokens] });
  }

  /**
   * The settings drift check found a difference for the link `epoch`
   * (ROADMAP P1-07; RUN_PLAN §7.2 step 6): NEEDS_REVIEW. It only adds an
   * overlay, so it can never loosen a gate; a report for an earlier link,
   * or with the link down, is ignored by the reducer.
   */
  reportDrift(epoch: number): void {
    this.dispatch({ type: 'driftDetected', epoch });
  }

  /** The restore after an update is over: the question about the position, left open for it, is asked now (SAFETY §4.8). */
  restoreEnded(): void {
    this.dispatch({ type: 'restoreEnded', epoch: this.state.epoch });
  }

  /** The user kept the board's settings as the reference (C23): NEEDS_REVIEW for the link `epoch` is resolved (OD-13 §5). */
  resolveDrift(epoch: number): void {
    this.dispatch({ type: 'driftResolved', epoch });
  }

  /**
   * One settings write (SAFETY §4.6, amendment 2026-11-02): decided by the allow-matrix (the settings
   * kind, idle, approved board), screened against the schema, then the idle gate reads, the write and a
   * read-back, one line at a time. The result appears in `snapshot.settingWrite`.
   */
  writeSetting(key: string, value: number, notFitted = false): Decision {
    return this.decide({ intent: 'settingsWrite', key, value, ...(notFitted ? { notFitted: true as const } : {}) });
  }

  /** Any other intent: decided by the matrix and the session (always denied in Phase 1). */
  request(request: SessionIntent): Decision {
    return this.decide(request);
  }

  protected append(entry: LogEntry, limit: number): void {
    this.#log.push(Object.freeze(entry));
    if (this.#log.length > limit) this.#log.splice(0, this.#log.length - limit);
  }
}

/** Printable ASCII as is; everything else as `\xNN`, `\n` as `\n`. */
export function escape(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    if (b === 0x0a) out += '\\n';
    else if (b >= 0x20 && b <= 0x7e && b !== 0x5c) out += String.fromCharCode(b);
    else out += `\\x${b.toString(16).padStart(2, '0')}`;
  }
  return out;
}
