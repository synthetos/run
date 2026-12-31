import type { ApprovedBuilds } from '@synthetos/protocol';
import type { Release } from '@synthetos/safety';
import type { TransportSource } from '../transport.ts';
import type { LiftConfig } from './stopLift/types.ts';
import type { SessionTimings } from './types.ts';

/** The timer functions the session needs (a real clock in the worker, a virtual one in tests). */
export interface SessionClock {
  now(): number;
  setTimeout(callback: () => void, delayMs: number): number;
  /** Enqueue a fresh task without nesting timers when available. */
  postTask?(callback: () => void): void;
  clearTimeout(id: number): void;
}

export interface SessionFeatures extends LiftConfig {
  readonly phoneControl?: boolean;
}

export interface SessionConfig extends SessionFeatures {
  /** The allow-matrix release the session enforces. Phase 1: `PHASE_1_RELEASE`. */
  readonly release: Release;
  /** The verified approved-builds manifest used to classify (`NO_APPROVED_BUILDS` keeps every board READ_ONLY). */
  readonly manifest: ApprovedBuilds;
  readonly timings: SessionTimings;
}

export interface MachineSessionOptions extends SessionFeatures {
  readonly source: TransportSource;
  readonly clock: SessionClock;
  /** Default `NO_APPROVED_BUILDS`: every board is classified READ_ONLY. */
  readonly manifest?: ApprovedBuilds;
  /** Default `PHASE_1_RELEASE`. */
  readonly release?: Release;
  readonly timings?: Partial<SessionTimings>;
  /** Entries kept in the TX/RX log. Default 2000. */
  readonly logLimit?: number;
  /** Bound of the wire transcript, in payload bytes. Default `EVENT_LOG_MAX_BYTES`. */
  readonly transcriptMaxBytes?: number;
}
