import type { ApprovedBuilds } from '@synthetos/protocol';
import type { Release } from '@synthetos/safety';
import type { TransportSource } from '../transport.ts';
import type { LiftConfig } from './stopLift/types.ts';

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

/** Timing of the read-only session. Every value is in milliseconds. */
export interface SessionTimings {
  /** No answer to the first `{sr:null}` within this → ORPHANED_MOTION, unclassified (PN §2.3 step 0). */
  readonly firstAnswerMs: number;
  /** No answer to any later probe GET within this → ORPHANED_MOTION (continued silence, PN §2.3 step 0). */
  readonly probeAnswerMs: number;
  /** No answer to a read after classification within this → STALE (SAFETY §4.2). */
  readonly readAnswerMs: number;
  /** Quiet time after a READY banner before the probe restarts (the board reset during the probe). */
  readonly bannerSettleMs: number;
  /** How long to wait for SYSTEM READY after a boot banner (PN §2.3 step 1). */
  readonly bannerWaitMs: number;
  /** Interval between the two polled reads that verify an `ackFault` (SAFETY §4.2 "two consecutive polled reads"). */
  readonly verifyIntervalMs: number;
  /**
   * Watchdog fallback (SAFETY §4.2 as amended 2026-11-02): only while the board's heartbeat is not on (before
   * the connect-time configuration, or firmware without `rt`). After this much received silence on an idle,
   * classified link the session asks for proof of life once (ENQ on EN, else a `stat` GET).
   */
  readonly livenessIdleMs: number;
  /** Watchdog: no byte within this after asking for proof of life is unexpected silence → STALE (SAFETY §4.2, T-S11). */
  readonly staleAfterMs: number;
  /**
   * With the heartbeat on (amendment 2026-11-02): no status report, heartbeat or answer for this long is
   * "No reports from the board" → STALE. Nothing is sent to ask; the heartbeat is the proof of life.
   */
  readonly reportSilenceMs: number;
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
