/**
 * `MachineSession`: the single writer (ROADMAP P1-02; RUN_PLAN §5.1 rule 1,
 * §5.4; OLD-TP §4.2; SAFETY T-S39).
 *
 * It runs in `machine.worker` and is the only code that writes to the
 * serial port. It owns the reducer's state, carries out the effects the
 * reducer returns, and turns everything that happens (bytes read, writes
 * completing, timers, the link dropping) back into reducer events.
 *
 * Nothing here reads an account, a session cookie or the network
 * (DECISIONS D1; RUN_PLAN §5.4 "It has no network code").
 *
 * Writing:
 * - Lines (GETs) go out one at a time, in order, through a queue that waits
 *   while the board has sent XOFF. Realtime bytes (`!`, ENQ) never wait for
 *   XOFF or for that queue: they are handed to the transport at once
 *   (SAFETY §4.1 Feedhold row "written even under XOFF"; §4.4 step 1). The
 *   `GuardedTransport` still lets a line already being written finish first
 *   (at most one ~32-byte GET), so a `!` never lands inside a line.
 * - Every write passes two independent checks right before the transport:
 *   the allow-matrix for its intent (`read`, `feedhold`, `enq`) in the
 *   current state, and the Phase 1 byte gate (writePolicy.ts). A refusal is
 *   a FAULT, never a send.
 * - The transport is a `GuardedTransport` (no abort, nothing that ends a
 *   line after a failed write, writes serialised), opened with the session
 *   options from dialect data.
 */
import { checkQueuedLine } from './missingSwitch.ts';
import { describe } from './describe.ts';
import { enqueueLine } from './lineQueue.ts';
import { SessionCommands, escape } from './sessionCommands.ts';
export { escape, type ConnectOutcome, type LogEntry } from './sessionCommands.ts';
import { NO_APPROVED_BUILDS, createInboundDecoder, type ApprovedBuilds, type Inbound } from '@synthetos/protocol';
import { PHASE_1_RELEASE, type Decision, type Intent } from '@synthetos/safety';
import { GuardedTransport } from '../guardedTransport.ts';
import { TranscriptReader } from './transcript.ts';
import { EventLog } from '../eventLog.ts';
import { SESSION_OPEN_OPTIONS } from '../openPolicy.ts';
import type { PortSelector, Transport, TransportSource } from '../transport.ts';
import { LostLine } from './lostLine.ts';
import type { SessionRuntime, QueuedLine } from './sessionRuntime.ts';
import type { SessionSnapshot } from './snapshot.ts';
import { DEFAULT_TIMINGS, type RealtimeName, type SessionConfig, type SessionEffect, type SessionEvent, type SessionIntent, type SessionState, type TimerId } from './types.ts';
import type { MachineSessionOptions, SessionClock } from './sessionOptions.ts';
export type { MachineSessionOptions, SessionClock } from './sessionOptions.ts';
/** The wire transcript of the last link that opened, as JSONL (P1-08). */
export type { TranscriptExport } from './transcript.ts';
interface Link {
  readonly epoch: number;
  inner: Transport | null;
  guarded: GuardedTransport | null;
  closing: boolean;
  /** Settles when the link is fully closed; false when closing its port failed. */
  closed: Promise<boolean> | null;
  /** The wire transcript of this link, from the moment its port opened (P1-08). */
  wire: EventLog | null;
}

export class SessionExecutor extends SessionCommands {
  readonly #runtime: SessionRuntime;
  readonly #source: TransportSource;
  readonly #clock: SessionClock;
  #config: SessionConfig;
  readonly #logLimit: number;
  #state: SessionState;
  readonly #lostLine = new LostLine();
  #snapshot: SessionSnapshot;
  #link: Link | null = null;
  /** The observer witness must be retired before handing motion or output bytes to the transport. */
  beforeActuation?: () => void;
  protected realtimeWrite: Promise<boolean> | null = null;
  readonly #events: SessionEvent[] = [];
  #processing = false;
  readonly #timers = new Map<TimerId, number>();
  readonly #wireOptions: { readonly maxBytes?: number };
  /** The transcript of the most recent link that opened (it stays after a disconnect, for export). */
  #wire: EventLog | null = null;
  readonly transcript: TranscriptReader;
  /** The board's XOFF, as the executor saw it in the byte stream (lines wait; realtime does not). */
  #xoff = false;
  #xonWaiters: (() => void)[] = [];
  readonly #lines: QueuedLine[] = [];
  #lineWorker = false;
  #lastDecision: { readonly intent: Intent; readonly decision: Decision } | null = null;

  constructor(options: MachineSessionOptions, runtime: SessionRuntime) {
    super();
    this.#runtime = runtime;
    this.#state = runtime.initialState();
    this.#snapshot = runtime.snapshotOf(this.#state);
    this.#source = options.source;
    this.#clock = options.clock;
    this.transcript = new TranscriptReader(options.clock, () => this.#wire);
    this.#config = Object.freeze({
      release: options.release ?? PHASE_1_RELEASE, phoneControl: options.phoneControl === true,
      manifest: options.manifest ?? NO_APPROVED_BUILDS,
      timings: Object.freeze({ ...DEFAULT_TIMINGS, ...options.timings }),
      ...(options.liftBuilds === undefined ? {} : { liftBuilds: options.liftBuilds }),
    });
    this.#logLimit = options.logLimit ?? 2000;
    this.#wireOptions = options.transcriptMaxBytes === undefined ? {} : { maxBytes: options.transcriptMaxBytes };
  }

  /** The current snapshot. */
  get snapshot(): SessionSnapshot {
    return this.#snapshot;
  }

  /** The reducer state (tests and the worker's status reply). */
  get state(): SessionState {
    return this.#state;
  }

  /**
   * Settles once the last link's port is closed (at once when no link is closing). The flasher waits for it before
   * it opens the same port in bootloader role: a port that is still closing cannot be opened again. False when the
   * close failed: the port may still be held.
   */
  portReleased(): Promise<boolean> {
    const link = this.#link;
    return link !== null && link.closing && link.closed !== null ? link.closed : Promise.resolve(true);
  }

  /** Disconnect. Resolves once the port is closed (or at once when the matrix denies it). */
  async disconnect(): Promise<Decision> {
    const link = this.#link;
    const decision = this.decide({ intent: 'disconnect' });
    // The close effect ran during the intent, so the link's close has started.
    if (decision.allowed && link !== null) await link.closed;
    return decision;
  }

  /**
   * The verified approved-builds manifest the next connect classifies against
   * (ROADMAP P1-03). The worker verifies the signed file before each connect
   * and hands the result here. Taken only while NOT_CONNECTED, so a session in
   * progress is never reclassified; returns false (and changes nothing)
   * otherwise. `note` goes to the session log.
   */
  useApprovedBuilds(manifest: ApprovedBuilds, note?: string): boolean {
    if (this.#state.base !== 'NOT_CONNECTED' || this.#state.overlays.includes('LOST')) return false;
    this.#config = Object.freeze({ ...this.#config, manifest });
    if (note !== undefined) this.#note(note);
    return true;
  }

  // The worker checks the identical pure transition before committing the
  // interrupted-search record. Only dispatch may execute its effects.
  readonly homeCheck = {
    stops: 0,
    preview: (axes: Extract<SessionIntent, { intent: 'home' }>['axes']) => {
      const request = { intent: 'home', axes } as const;
      const result = this.#runtime.reduce(this.#config, this.#state, { type: 'intent', at: this.#clock.now(), request });
      return result.effects.find(e => e.kind === 'decision')?.decision;
    },
  };

  // --- Event loop -----------------------------------------------------------

  /** Pure preview: same reducer and release, no dispatch, state mutation or writes.
   * The real request repeats this decision and polls the board before boot. */
  flashDecision(): Decision {
    const preview = this.#runtime.reduce(this.#config, this.#state, { type: 'intent', at: this.#clock.now(), request: { intent: 'flash' } });
    return preview.effects.find(e => e.kind === 'decision')!.decision;
  }

  protected decide(request: SessionIntent, pageVisible = true): Decision {
    this.#lastDecision = null;
    this.dispatch({ type: 'intent', at: this.#clock.now(), request, pageVisible });
    const decided = this.#lastDecision as { readonly intent: Intent; readonly decision: Decision } | null;
    /* c8 ignore next -- every intent transition carries exactly one decision (session-reducer tests); fail closed regardless */
    return decided?.decision ?? { allowed: false, reason: 'The request was not decided.', remedy: 'Reload the page.', citation: 'ROADMAP P1-02 (fail closed)' };
  }

  protected dispatch(event: SessionEvent): void {
    // A Home or a Start that waits for its record is not sent after any of these three.
    if (event.type === 'intent' && event.request.intent === 'spindleOffNow') this.homeCheck.stops++;
    if (event.type === 'intent' && (event.request.intent === 'feedhold' || event.request.intent === 'stopJob')) {
      this.homeCheck.stops++;
      this.transcript.interrupt();
    }
    this.#events.push(event);
    if (this.#processing) return;
    this.#processing = true;
    const before = this.#state;
    try {
      for (let next = this.#events.shift(); next !== undefined; next = this.#events.shift()) {
        const { state, effects } = this.#runtime.reduce(this.#config, this.#state, next);
        this.#state = state;
        if (effects.some(startsActivity)) this.beforeActuation?.();
        for (const effect of effects) this.#run(effect);
      }
    } finally {
      this.#processing = false;
    }
    if (this.#state !== before) {
      this.#snapshot = this.#lostLine.receipt(this.#runtime.snapshotOf(this.#state, this.#config));
      this.notify();
    }
  }

  #run(effect: SessionEffect): void {
    switch (effect.kind) {
      case 'decision':
        this.#lastDecision = { intent: effect.intent, decision: effect.decision };
        return;
      case 'log':
        this.#note(effect.text);
        return;
      case 'acquireTransport':
        void this.#acquire(effect.epoch, effect.port);
        return;
      case 'open':
        void this.#open(effect.epoch);
        return;
      case 'writeLine': {
        enqueueLine(this.#lines, effect, this.#state);
        void this.#drainLines();
        return;
      }
      case 'writeRealtime':
        this.realtimeWrite = this.#writeRealtime(effect.epoch, effect.name, effect.byte, effect.intent);
        return;
      case 'tightenLineCap': {
        const guarded = currentGuarded(this.#link, effect.epoch);
        try {
          guarded?.tightenLineCap(effect.maxLineBytes);
        } catch {
          // Already at least as tight.
        }
        return;
      }
      case 'close':
        this.#close(effect.epoch);
        return;
      case 'armTimer': {
        const old = this.#timers.get(effect.id);
        if (old !== undefined) this.#clock.clearTimeout(old);
        // A fired handle is always the current one: re-arming and cancelling clear the old handle first.
        const handle = this.#clock.setTimeout(() => {
          this.#timers.delete(effect.id);
          this.dispatch({ type: 'timer', id: effect.id, seq: effect.seq, at: this.#clock.now() });
        }, effect.ms);
        this.#timers.set(effect.id, handle);
        return;
      }
      case 'cancelTimer': {
        // The reducer cancels only timers it armed and that have not fired, so the handle is present.
        this.#clock.clearTimeout(this.#timers.get(effect.id) as number);
        this.#timers.delete(effect.id);
        return;
      }
    }
  }

  // --- Link -----------------------------------------------------------------

  async #acquire(epoch: number, port: PortSelector): Promise<void> {
    // A previous link may still be closing: never hold two ports.
    const previous = this.#link;
    // A previous link has always started closing before a new connect is allowed.
    if (previous !== null) await previous.closed;
    // Disconnected while the previous port was closing: do not even ask for the port.
    if (this.#state.epoch !== epoch) return;
    const link: Link = { epoch, inner: null, guarded: null, closing: false, closed: null, wire: null };
    this.#link = link;
    let inner: Transport | null;
    try {
      inner = await this.#source.request(port);
    } catch (error) {
      this.dispatch({ type: 'transportUnavailable', epoch, reason: `the transport source failed: ${describe(error)}` });
      return;
    }
    if (link.closing || this.#state.epoch !== epoch) return; // abandoned; the inner transport was never opened
    if (inner === null) {
      const why = this.#source.kind === 'none' ? 'this build cannot connect to a controller' : 'no port was chosen';
      this.dispatch({ type: 'transportUnavailable', epoch, reason: why });
      return;
    }
    link.inner = inner;
    this.dispatch({ type: 'transportAcquired', epoch });
  }

  async #open(epoch: number): Promise<void> {
    // Emitted in the same turn as transportAcquired, which #acquire dispatched with this link's inner transport set.
    const link = this.#link as Link;
    const guarded = new GuardedTransport(link.inner as Transport);
    link.guarded = guarded;
    guarded.onDisconnect(() => this.dispatch({ type: 'linkLost', epoch, at: this.#clock.now() }));
    try {
      await guarded.open(SESSION_OPEN_OPTIONS);
    } catch (error) {
      this.#note(`open refused: ${describe(error)}`);
      this.dispatch({ type: 'openFailed', epoch, reason: `the port was not opened: ${describe(error)}` });
      return;
    }
    // Disconnected while opening: #close already closed the guard (a guard that is opening closes once it opens).
    if (link.closing) return;
    // A disconnect during the open was recorded by the guard from construction.
    if (guarded.disconnected) {
      this.dispatch({ type: 'openFailed', epoch, reason: 'the link dropped while the port was opening' });
      this.#close(epoch);
      return;
    }
    this.#xoff = false;
    link.wire = new EventLog(this.#clock.now(), this.#wireOptions);
    this.#wire = link.wire;
    void this.#read(link, guarded);
    this.dispatch({ type: 'opened', epoch, info: guarded.info(), checkAnswerOwed: link.inner?.checkAnswerOwed === true });
  }

  async #read(link: Link, guarded: GuardedTransport): Promise<void> {
    const decoder = createInboundDecoder();
    try {
      for await (const chunk of guarded.readable) {
        if (link.closing) break;
        link.wire?.rx(this.#clock.now(), chunk);
        for (const event of decoder.push(chunk)) this.#inbound(link.epoch, event);
      }
    } catch {
      // A disconnect errors the stream.
    }
    // The stream ended or failed without a close in progress: the link is gone.
    if (!link.closing) this.dispatch({ type: 'linkLost', epoch: link.epoch, at: this.#clock.now() });
  }

  #inbound(epoch: number, event: Inbound): void {
    if (event.kind === 'FlowSignal') {
      this.#xoff = event.signal === 'xoff';
      if (!this.#xoff) this.#releaseXon();
    } else {
      this.append({ t: this.#clock.now(), dir: 'rx', text: event.line }, this.#logLimit);
      // A boot banner means the board restarted, and it always starts in XON without sending one
      // (@cite EN xio/xio_usart.c:128-130; TG xio/xio_usart.c:128-130): an XOFF from before the reset no longer holds.
      if (event.kind === 'Banner' && this.#xoff) {
        this.#xoff = false;
        this.#releaseXon();
      }
    }
    this.dispatch({ type: 'inbound', epoch, at: this.#clock.now(), event });
  }

  #close(epoch: number): void {
    const link = this.#link;
    if (link === null || link.epoch !== epoch) return;
    link.closing = true;
    this.#releaseXon();
    // Every queued line belongs to this link or an older one: none of them may be written now.
    this.#lines.length = 0;
    const guarded = link.guarded;
    link.closed = guarded === null ? Promise.resolve(true) : guarded.close().then(() => true, () => false);
  }

  // --- Writing --------------------------------------------------------------

  protected beforeLine?: () => boolean;

  async #drainLines(): Promise<void> {
    if (this.#lineWorker) return;
    this.#lineWorker = true;
    try {
      for (let item = this.#lines.shift(); item !== undefined; item = this.#lines.shift()) {
        // Lines wait while the board has sent XOFF; realtime bytes do not (they never enter this queue).
        while (this.#xoff && currentGuarded(this.#link, item.epoch) !== null) await new Promise<void>((resolve) => this.#xonWaiters.push(resolve));
        const guarded = currentGuarded(this.#link, item.epoch);
        if (guarded === null) continue;
        // The board reset while this line waited (its XOFF ended with the boot banner): the probe starts
        // again from {sr:null} (PN §2.3 step 0), so nothing from before the reset is written ahead of it.
        if (this.#state.probe !== null && this.#state.probe.settling !== 'none') {
          this.#note('not written: the board reset while this line waited; the probe starts again from {sr:null}');
          this.dispatch({ type: 'lineDropped', epoch: item.epoch, seq: item.seq });
          continue;
        }
        // A deadline reached during a reducer turn queues the FAULT behind
        // this transition. Drop this job line now and let the fault latch
        // before the other lines from this same batch reach the write gate.
        if (item.job !== undefined && this.beforeLine?.()) {
          this.dispatch({ type: 'lineDropped', epoch: item.epoch, seq: item.seq, index: item.job });
          await Promise.resolve();
          continue;
        }
        const check = checkQueuedLine(this.#runtime, [this.#state, item.emitted, this.#config.release, item], this.#clock.now());
        if (check !== undefined) {
          this.#note(check.reason);
          /* c8 ignore next -- the reducer only asks for GETs readable when it asks, so 'refused' needs a bug there; checkWrite's tests cover it */
          const event: SessionEvent =
            check.kind === 'denied'
              ? { type: 'lineDropped', at: this.#clock.now(), epoch: item.epoch, seq: item.seq, ...(item.job === undefined ? {} : { index: item.job }) }
              : { type: 'writeRefused', epoch: item.epoch, at: this.#clock.now(), detail: check.reason };
          this.dispatch(event);
          continue;
        }
        this.append({ t: this.#clock.now(), dir: 'tx', text: escape(item.bytes) }, this.#logLimit);
        this.#wireTx(item.bytes);
        try {
          await guarded.writeLine(item.bytes);
          this.#lostLine.written(item);
        } catch (error) {
          this.dispatch({ type: 'writeFailed', epoch: item.epoch, at: this.#clock.now(), detail: describe(error) });
          continue;
        }
        this.dispatch({ type: 'lineWritten', epoch: item.epoch, seq: item.seq, at: this.#clock.now() });
      }
    } finally {
      this.#lineWorker = false;
    }
  }

  async #writeRealtime(epoch: number, name: RealtimeName, byte: number, issuedBy?: Intent): Promise<boolean> {
    const guarded = currentGuarded(this.#link, epoch);
    const bytes = Uint8Array.of(byte);
    const check = this.#runtime.checkRealtime(this.#state, this.#config.release, bytes, name, issuedBy);
    /* c8 ignore start -- a realtime byte is written in the same turn the reducer allowed it on an open link, so the link cannot be closing and the matrix cannot have changed; the reducer only emits ! and an allowed ENQ. checkWrite's own tests cover every outcome. */
    if (guarded === null) return false;
    if (check !== undefined) {
      this.#note(check.reason);
      if (check.kind === 'refused') this.dispatch({ type: 'writeRefused', epoch, at: this.#clock.now(), detail: check.reason });
      return false;
    }
    /* c8 ignore stop */
    this.append({ t: this.#clock.now(), dir: 'tx', text: escape(bytes) }, this.#logLimit);
    this.#wireTx(bytes);
    try {
      await guarded.writeLine(bytes);
      return currentGuarded(this.#link, epoch) === guarded && !this.#state.overlays.includes('LOST');
    } catch (error) {
      this.dispatch({ type: 'writeFailed', epoch, at: this.#clock.now(), detail: describe(error) });
      return false;
    }
  }

  /**
   * Called only with a current guard for the link, which opened (so its transcript exists).
   * It must never throw: it runs just before the `!` is written, and a recording fault may not stop that.
   */
  #wireTx(bytes: Uint8Array): void {
    /* c8 ignore next -- a current guard always belongs to a link whose port opened; never throw ahead of the write regardless */
    this.#link?.wire?.tx(this.#clock.now(), bytes);
  }

  #releaseXon(): void {
    const waiters = this.#xonWaiters;
    this.#xonWaiters = [];
    for (const resolve of waiters) resolve();
  }

  #note(text: string): void {
    this.append({ t: this.#clock.now(), dir: 'note', text }, this.#logLimit);
  }
}

function currentGuarded(link: Link | null, epoch: number): GuardedTransport | null {
  return link !== null && link.epoch === epoch && !link.closing ? link.guarded : null;
}

function startsActivity(effect: SessionEffect): boolean {
  if (effect.kind === 'writeRealtime') return effect.name === 'resume';
  return effect.kind === 'writeLine' && (effect.motion !== undefined || effect.intent === 'jobLine');
}
