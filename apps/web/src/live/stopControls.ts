/**
 * The workspace page's stop controls (ROADMAP P1-06): the W2 Pause button,
 * Escape, and the observer tab's Pause-request and Stop-job-request
 * buttons, with what the machine strip shows for them.
 *
 * Started by the workspace entry right after hydration and before LIVE
 * entry is mounted, so Escape and the requests work whatever happens to
 * sign-in, the advisory or LIVE entry (DECISIONS D1: stop is never gated).
 *
 * Pause, from the button or Escape:
 * 1. In a tab that controls a machine (LIVE, or its own worker holds a
 *    machine lock), the feedhold intent goes straight to this tab's worker.
 * 2. In every tab, a `pause` stop request is broadcast to every machine
 *    worker of this browser (all LIVE machines, SAFETY §4.3), and each
 *    machine's acknowledgement is reported; a missing one is STOP NOT
 *    DELIVERED.
 * Both happen synchronously in the event handler (T-S18, T-S19); nothing
 * is awaited first.
 */

import { changeFlag, changeOut } from './changeOut.ts';
import { finishedCycle } from '../pendant/finishedCycle.ts';
import { confirmedOff } from '../machine-worker/outputState.ts';
import { signal, type Signal } from '@preact/signals';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import { machineLockName, type StopAction } from '../machine-worker/stopChannel.ts';
import type { StopBarView } from '../shell/SafetyBar.tsx';
import { NO_ROLE, type StopOutcome, type TabRole, type Timers } from './tabStop.ts';

/** The worker's snapshot, typed through the worker RPC (T-S39: no page module imports @synthetos/machine). */
type SessionSnapshot = SnapshotMessage['snapshot'];

/** How long a "delivered" line stays in the machine strip. A STOP NOT DELIVERED stays until the next request. */
export const DELIVERED_SHOWN_MS = 5000;
/** How long "Pausing…" waits for a report of the hold before it says the board has not answered (SAFETY §4.4 step 4). */
export const PAUSE_ANSWER_MS = 2000;

export const IDLE_VIEW: StopBarView = Object.freeze({ available: false, prominent: false, band: null, outcome: null });

/** Machine classes during which something may be moving or held (Pause and Stop job are shown prominently). */
const MOVING_CLASSES: ReadonlySet<string> = new Set(['running', 'held', 'probing', 'homing', 'jogging', 'programStop', 'unknown', 'initializing']);

/**
 * True when anything could be moving, held or queued on this tab's machine: a moving or held class, a
 * non-zero velocity, motion this page did not send (ORPHANED_MOTION), or a lost link (it may still be
 * moving). Pause and Stop job are then prominent; otherwise quiet. They are never disabled by this.
 */
export function mayBeMoving(snapshot: SessionSnapshot | null): boolean {
  if (snapshot === null || snapshot.base === 'NOT_CONNECTED') return false;
  if (snapshot.overlays.includes('ORPHANED_MOTION') || snapshot.overlays.includes('LOST') || snapshot.overlays.includes('FAULT')) return true;
  const live = snapshot.live;
  if (typeof live.vel === 'number' && live.vel !== 0) return true;
  if (finishedCycle(snapshot)) return false;
  return live.machineClass !== undefined && MOVING_CLASSES.has(live.machineClass);
}

const QUEUED_PHASES = new Set(['preparing', 'running', 'draining', 'ending', 'pausing', 'resuming', 'refused', 'outputsOff']);

/** True when the last report says the machine is at rest (idle or ended) with nothing queued from elsewhere. */
export function atRest(snapshot: SessionSnapshot | null): boolean {
  if (snapshot === null || snapshot.base === 'NOT_CONNECTED' || mayBeMoving(snapshot)) return false;
  if (snapshot.job && QUEUED_PHASES.has(snapshot.job.phase)) return false;
  return snapshot.live.machineClass === 'idle' || snapshot.live.machineClass === 'end' || finishedCycle(snapshot);
}

/** A Pause holds a job that has nothing moving, as before its first line: the strip says so itself (stripState.ts). */
function jobHeld(snapshot: SessionSnapshot | null): boolean {
  return snapshot?.job?.phase === 'paused';
}

export interface StopControlsDeps {
  /** Broadcasts a stop request and resolves with each machine's outcome (TabStop.request). */
  readonly broadcast: (action: StopAction, press?: string) => Promise<StopOutcome>;
  /** The id of a new press of Stop job (machine-worker/stopPress.ts): every copy of it carries the same one. */
  readonly newPress?: () => string;
  /** Sends the feedhold intent straight to this tab's worker (only called while this tab controls a machine). */
  readonly pauseOwnWorker: () => void;
  /** Sends the Stop job intent straight to this tab's worker (only while this tab controls a machine; Phase 1 answers with `!`). */
  readonly stopJobOwnWorker?: (press?: string) => void;
  readonly timers: Timers;
}

/** At rest in the hold of the job's own M0 or M1 (edge-next: program stop with hold 6). */
function atProgramStop(s: SessionSnapshot | null): boolean {
  return s?.job?.phase === 'programStop' && s.live.machineClass === 'programStop' && s.live.hold === 6 && s.live.vel === 0;
}

/** The stop goes out whether or not its press can be named. */
function pressOrNone(newPress: StopControlsDeps['newPress']): string | undefined {
  try {
    return newPress?.();
  } catch {
    return undefined;
  }
}

function crossesHold(previous: SessionSnapshot | null, next: SessionSnapshot | null): boolean {
  return next?.base === 'HELD' || previous?.base === 'HELD' || next?.job?.phase === 'resuming';
}

/** The hold a Pause asked for came and went (Resume, Stop job): only what moves now keeps the buttons loud. */
function holdOver(before: boolean, now: boolean): boolean {
  return before && !now;
}

// Observe a new homing hold, then the abort that releases it. This only
// retires the Pause answer timer. It never establishes held or verified rest.
function homeAnswer(previous: SessionSnapshot | null, next: SessionSnapshot | null, seen: boolean) {
  const interrupted = !!next?.live.interruptedHome;
  const answered = seen || (previous?.base === 'HOMING' && previous.live.hold === 0 &&
    interrupted && (next.live.hold === 4 || next.live.hold === 6));
  return { answered, ended: answered && interrupted && next.live.hold === 0 && next.live.vel === 0 };
}

/** Connected again, and the board is identified: its own state is on the strip from here on. */
function boardRead(snapshot: SessionSnapshot | null): boolean {
  return snapshot !== null && Boolean(snapshot.classification) && !snapshot.overlays.includes('LOST');
}

export class StopControls {
  readonly view: Signal<StopBarView> = signal(IDLE_VIEW);
  readonly role: Signal<TabRole> = signal(NO_ROLE);
  /** Whether this tab is LIVE, for the observer panel. */
  readonly liveState: Signal<boolean> = signal(false);
  readonly #deps: StopControlsDeps;
  #live = false;
  #observer = false;
  #holdWanted = false;
  #homingAnswer = false;
  #snapshot: SessionSnapshot | null = null;
  #outcome: StopBarView['outcome'] = null;
  #clearOutcome: unknown = null;
  /** The outcome shown is this tab's own board refusing on a lost link: it ends when the board is read again. */
  #lostLink = false;
  #requests = 0;
  #connection = 0;
  #pauseGeneration = 0;
  /** The machine was at rest when the latest Pause was pressed (the message then says nothing changed). */
  #idleAtPress = false;
  /** A change was on its way at the latest Pause or since (changeOut.ts). */
  #changeOut = false;
  /** The latest Stop job or Spindle off found this tab's board in a state where only `!` goes out. */
  #holdOnly = false;
  /**
   * What the latest Pause has come to in this LIVE tab (SAFETY §4.4 step 4, amended 2026-11-02): `pausing`
   * until a hold is reported, `no-answer` when none was within PAUSE_ANSWER_MS, `idle` when the machine was
   * or came to rest. A reported hold is shown from the snapshot itself.
   */
  #pausePhase: 'none' | 'pausing' | 'no-answer' | 'idle' = 'none';
  #pauseTimer: unknown = null;

  constructor(deps: StopControlsDeps) {
    this.#deps = deps;
  }

  get live(): boolean {
    return this.#live && !this.#observer;
  }

  /**
   * True when this tab controls a machine: LIVE, or its own worker holds a machine lock (the firmware path
   * connects without LIVE entry). Pause and Stop job are then this tab's own controls (D1, SAFETY §4.4).
   */
  get #controls(): boolean {
    return this.#snapshot?.port != null || this.live || this.role.value.own.length > 0;
  }

  /** The W2 button and Escape. */
  pause(): void {
    this.#homingAnswer = false;
    this.#idleAtPress = false;
    this.#changeOut = changeOut(this.#snapshot);
    if (this.#controls) {
      const s = this.#snapshot;
      if (!disconnected(s)) {
        const idle = !this.#observer && atRest(s);
        this.#idleAtPress = idle && !jobHeld(s) && s?.base !== 'STOPPING_JOB';
        this.#holdWanted = !idle;
        if (idle || this.#held()) this.#setPausePhase(this.#idleAtPress ? 'idle' : 'none');
        // Retrying still sends ! but cannot postpone the original deadline or hide its warning.
        else if (!awaitingHold(this.#pausePhase)) this.#setPausePhase('pausing');
      }
      try {
        this.#deps.pauseOwnWorker();
      } catch {
        // The broadcast below still reaches this tab's worker.
      }
    }
    this.request('pause');
  }

  /**
   * The Stop job button. In a tab that controls a machine the intent goes straight to this tab's worker, then a `stopJob`
   * request is broadcast to every machine worker of this browser, like Pause (SAFETY §4.3). Phase 1
   * answers Stop job with `!` only (SAFETY §4.4 READ_ONLY row); the outcome line says so.
   */
  stopJob(): void {
    const press = pressOrNone(this.#deps.newPress);
    if (this.#controls) {
      try {
        this.#deps.stopJobOwnWorker?.(press);
      } catch {
        // The broadcast below still reaches this tab's worker.
      }
    }
    this.request('stopJob', press);
  }

  /** A stop request to every machine worker (the observer's buttons, and step 2 of Pause). */
  request(action: StopAction, press?: string): void {
    if (action !== 'pause' && this.#controls) this.#supersedePause();
    const n = ++this.#requests;
    const connection = this.#connection;
    const generation = this.#pauseGeneration;
    const lost = this.#controls && disconnected(this.#snapshot);
    this.#holdOnly = action !== 'pause' && this.#controls && this.#snapshot?.fullStop === false;
    const sent = this.#deps.broadcast(action, press);
    this.#draw();
    void sent.then((outcome) => {
      if (n !== this.#requests) return; // A newer request owns the line.
      // Keep failure reports even when the requesting connection has gone away.
      if (outcome.kind === 'delivered' && (lost || connection !== this.#connection)) return;
      if (action === 'pause' && outcome.kind !== 'no-machine' &&
          (generation !== this.#pauseGeneration || this.#snapshot?.base === 'STOPPING_JOB')) {
        const machines = remainingReceipts(this.role.value, this.#snapshot, outcome.machines);
        if (!machines.length && outcome.kind === 'delivered') return;
        outcome = { ...outcome, machines };
      }
      this.#lostLink = outcome.kind === 'not-delivered' && disconnected(this.#snapshot) && outcome.machines.every(m => m.declined && this.role.value.own.includes(m.machine));
      this.#show(outcome);
    });
  }

  setLive(live: boolean): void {
    if (live === this.#live) return;
    this.#live = live;
    this.liveState.value = live;
    if (!live) this.#retirePause();
    this.#draw();
  }

  #retirePause(): void {
    this.#connection++;
    this.#homingAnswer = false;
    this.#holdWanted = false;
    this.#idleAtPress = false;
    this.#snapshot = null;
    this.#setPausePhase('none');
    if (this.#outcome?.kind === 'delivered') this.#outcome = null;
  }

  #updateReceipts(snapshot: SessionSnapshot | null): void {
    if (this.#lostLink && boardRead(snapshot)) {
      this.#lostLink = false;
      this.#outcome = null;
    }
    const started = jobStarted(this.#snapshot, snapshot);
    // The rest of the stop has followed by itself (SAFETY §4.4): its own receipt replaces "went out as Pause".
    const followed = this.#holdOnly && stoppedSince(this.#snapshot, snapshot);
    if (started) this.#connection++;
    if (followed) this.#holdOnly = false;
    if (started || followed) {
      if (this.#outcome?.kind === 'delivered') this.#outcome = null;
    }
    if (crossesHold(this.#snapshot, snapshot) || crossesStop(this.#snapshot, snapshot)) this.#supersedePause();
  }

  // A local stop supersedes a successful local delivery, never an outstanding hold check or a failure.
  #supersedePause(): void {
    this.#pauseGeneration++;
    this.#idleAtPress = false;
    if (this.#pausePhase === 'idle') this.#setPausePhase('none');
    const prior = this.#outcome;
    if (prior?.action !== 'pause') return;
    const machines = remainingReceipts(this.role.value, this.#snapshot, prior.machines);
    this.#outcome = machines.length || prior.kind === 'not-delivered'
      ? { kind: prior.kind, action: prior.action, machines } : null;
  }

  setSnapshot(snapshot: SessionSnapshot | null, observer = false): void {
    const wasHeld = this.#held();
    this.#observer = observer;
    if (connectionChanged(this.#snapshot, snapshot) && !observerStartup(this.#snapshot, snapshot, this.#controls, this.role.value)) this.#retirePause();
    const response = homeAnswer(this.#snapshot, snapshot, this.#homingAnswer);
    this.#homingAnswer = response.answered;
    this.#updateReceipts(snapshot);
    const stopping = crossesStop(this.#snapshot, snapshot);
    this.#snapshot = snapshot;
    this.#changeOut ||= changeOut(snapshot);
    const rest = atRest(snapshot);
    if (rest || holdOver(wasHeld, this.#held())) this.#holdWanted = false;
    if (awaitingHold(this.#pausePhase)) {
      if (this.#held() || response.ended || (rest && (stopping || jobHeld(snapshot)))) this.#setPausePhase('none');
      else if (rest) this.#setPausePhase('idle');
    }
    this.#draw();
  }

  #held(): boolean {
    const s = this.#snapshot;
    return this.#controls && !disconnected(s) && (s?.live.machineClass === 'held' || atProgramStop(s));
  }

  #setPausePhase(phase: 'none' | 'pausing' | 'no-answer' | 'idle'): void {
    if (this.#pauseTimer !== null) this.#deps.timers.clearTimeout(this.#pauseTimer);
    this.#pauseTimer = null;
    this.#pausePhase = phase;
    if (phase === 'pausing') {
      this.#pauseTimer = this.#deps.timers.setTimeout(() => {
        this.#pauseTimer = null;
        if (this.#pausePhase !== 'pausing') return;
        this.#pausePhase = 'no-answer';
        this.#draw();
      }, PAUSE_ANSWER_MS);
    } else if (phase === 'idle') {
      this.#pauseTimer = this.#deps.timers.setTimeout(() => {
        this.#pauseTimer = null;
        this.#pausePhase = 'none';
        this.#draw();
      }, DELIVERED_SHOWN_MS);
    }
  }

  setRole(role: TabRole): void {
    const previous = this.role.value;
    if (previous.observing && !this.#controls && previous.held.some(name => !role.held.includes(name))) this.#retirePause();
    this.role.value = role;
    this.#draw();
  }

  #show(outcome: StopOutcome): void {
    if (this.#clearOutcome !== null) this.#deps.timers.clearTimeout(this.#clearOutcome);
    this.#clearOutcome = null;
    this.#outcome =
      outcome.kind === 'no-machine'
        ? null
        : { kind: outcome.kind, action: outcome.action, machines: outcome.machines, ...(outcome.kind === 'delivered' && outcome.action === 'pause' && this.#idleAtPress ? { idle: true } : {}), ...(this.#holdOnly ? { holdOnly: true } : {}) };
    if (outcome.kind === 'delivered') {
      this.#clearOutcome = this.#deps.timers.setTimeout(() => {
        this.#clearOutcome = null;
        this.#outcome = null;
        this.#draw();
      }, DELIVERED_SHOWN_MS);
    }
    this.#draw();
  }

  #draw(): void {
    const role = this.role.value;
    const held = this.#held();
    const controls = this.#controls;
    const phase = controls ? this.#pausePhase : 'none';
    this.view.value = Object.freeze({
      available: controls || role.observing || role.released.length > 0,
      prominent: (controls && (mayBeMoving(this.#snapshot) || this.#holdWanted)) || role.released.length > 0,
      ...(held && confirmedOff(this.#snapshot) ? { outputsOff: true } : {}),
      ...(held && atProgramStop(this.#snapshot) ? { programStop: true } : {}),
      band: held ? 'held' : phase === 'pausing' ? 'pausing' : phase === 'no-answer' ? 'pause-no-answer' : phase === 'idle' ? 'paused-idle' : null,
      outcome: this.#outcome,
      ...changeFlag(this.#changeOut),
      ...onlyHolds(controls, this.#snapshot),
    });
  }
}

function disconnected(s: SessionSnapshot | null): boolean {
  return s?.base === 'NOT_CONNECTED' || s?.overlays.includes('LOST') === true;
}

function awaitingHold(phase: string): boolean {
  return phase === 'pausing' || phase === 'no-answer';
}

// The lock watcher can trail the first identified snapshot. Never guess that a peer's receipt is ours.
function remainingReceipts<T extends { readonly machine: string; readonly delivered: boolean }>(
  role: TabRole, s: SessionSnapshot | null, machines: readonly T[],
): readonly T[] {
  const id = s?.identity?.id;
  const local = id ? machineLockName(id, '') : null;
  return machines.filter(m => !m.delivered || (!role.own.includes(m.machine) && m.machine !== local));
}

function jobStarted(before: SessionSnapshot | null, now: SessionSnapshot | null): boolean {
  const job = now?.job;
  return !!job && job.startedAt !== null && job.startedAt !== before?.job?.startedAt;
}

function crossesStop(before: SessionSnapshot | null, now: SessionSnapshot | null): boolean {
  return now?.base === 'STOPPING_JOB' || before?.base === 'STOPPING_JOB';
}

/** A Stop job sequence has just finished. */
function stoppedSince(before: SessionSnapshot | null, now: SessionSnapshot | null): boolean {
  const receipt = now?.notices.motion;
  return receipt?.kind === 'stopped' && receipt.at !== before?.notices.motion?.at;
}

/** Stop job would only pause this tab's board now (SAFETY §4.4): no line may promise the spindle off. */
function onlyHolds(controls: boolean, snapshot: SessionSnapshot | null): { readonly onlyHolds?: true } {
  return controls && snapshot?.fullStop === false ? { onlyHolds: true } : {};
}

// Another worker's lock can be visible before the local subscription starts.
function observerStartup(previous: SessionSnapshot | null, next: SessionSnapshot | null, controls: boolean, role: TabRole): boolean {
  return !controls && role.observing && next?.base === 'NOT_CONNECTED' && (!previous || previous.base === 'NOT_CONNECTED');
}

function connectionChanged(before: SessionSnapshot | null, now: SessionSnapshot | null): boolean {
  return now === null || disconnected(now) || (before !== null && now.epoch !== before.epoch);
}
