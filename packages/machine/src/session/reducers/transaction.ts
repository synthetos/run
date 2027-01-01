import { OVERLAYS, type Decision, type Intent, type Overlay } from '@synthetos/safety';
import {
  type SessionConfig,
  type SessionEffect,
  type SessionState,
  type TimerId,
  type Transition
} from '../types.ts';
import { doubtCount } from '../positionCount.ts';
import { forgetWorkZeros } from '../workZeros.ts';
import { endCheckAnswer } from './checkAnswer.ts';

export class Tx {
  s: SessionState;
  readonly fx: SessionEffect[] = [];
  readonly config: SessionConfig;

  constructor(config: SessionConfig, state: SessionState) {
    this.config = config;
    this.s = state;
  }

  set(patch: Partial<SessionState>): void {
    this.s = { ...this.s, ...patch };
  }

  emit(effect: SessionEffect): void {
    this.fx.push(Object.freeze(effect));
  }

  decide(intent: Intent, decision: Decision): void {
    this.emit({ kind: 'decision', intent, decision: Object.freeze(decision) });
  }

  arm(id: TimerId, ms: number): void {
    const seq = this.s.timerSeq + 1;
    this.set({ timerSeq: seq, timers: { ...this.s.timers, [id]: seq } });
    this.emit({ kind: 'armTimer', id, seq, ms });
  }

  cancel(id: TimerId): void {
    if (this.s.timers[id] === undefined) return;
    const timers = { ...this.s.timers };
    delete timers[id];
    this.set({ timers });
    this.emit({ kind: 'cancelTimer', id });
  }

  cancelAll(): void {
    for (const id of Object.keys(this.s.timers) as TimerId[]) this.cancel(id);
  }

  requirePositionCheck(): void {
    this.addOverlay('UNKNOWN');
    this.set({ notices: { ...this.s.notices, positionCheckRequired: true } });
    doubtCount(this);
  }

  /** A reset or a fault seen on this link: its check is its own, so the reload may not end it (reloadCheck.ts). */
  requireOwnPositionCheck(): void {
    this.set({ previousBoards: undefined, settledBoards: undefined });
    this.requirePositionCheck();
  }

  addOverlay(o: Overlay): void {
    if (this.s.overlays.includes(o)) return;
    this.set({ overlays: OVERLAYS.filter((x) => x === o || this.s.overlays.includes(x)) });
  }

  removeOverlay(o: Overlay): void {
    if (!this.s.overlays.includes(o)) return;
    this.set({ overlays: this.s.overlays.filter((x) => x !== o) });
  }

  done(): Transition {
    endCheckAnswer(this);
    if (this.s.notices.positionCheckRequired && !this.s.overlays.includes('UNKNOWN')) {
      const { previousLiveSession: _prior, reloadBoard: _scope, positionCheckRequired: _check, ...notices } = this.s.notices;
      this.set({ notices });
    }
    if (this.s.overlays.includes('UNKNOWN')) forgetWorkZeros(this);
    return { state: deepFreezeState(this.s), effects: Object.freeze(this.fx) };
  }
}

export function deepFreezeState(s: SessionState): SessionState {
  return deepFreeze(s);
}

export function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  return Object.freeze(value);
}
