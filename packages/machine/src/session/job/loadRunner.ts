import type { ModesFinished } from './loadTicket.ts';
import type { SessionClock } from '../sessionExecutor.ts';
import type { SessionState, LoadFinished } from '../types.ts';
import { startNeedsSteps } from '../jobModes.ts';
import { prepare } from './prepare.ts';
import type { LoadTicket } from './loadTicket.ts';

export function ownsCheck(s: SessionState, ticket: LoadTicket): boolean {
  const j = s.job;
  if (s.epoch !== ticket.epoch || j?.check !== ticket || j.source !== ticket.source) return false;
  if (ticket.purpose === 'load') return j.phase === 'loading';
  return j.phase === 'checking' && s.base === 'PREAMBLE' && !j.stopping;
}

type Finished = LoadFinished | ModesFinished;

function* checkSteps(s: SessionState, ticket: LoadTicket): Generator<void, Omit<LoadFinished, 'at'> | Omit<ModesFinished, 'at'>> {
  if (ticket.purpose === 'modes') {
    return { type: 'modesFinished', ticket, needs: yield* startNeedsSteps(s, s.job!.lines) };
  }
  const plan = ticket.purpose === 'load' ? yield* checkFile(s) : (yield* prepare(s)).plan;
  return { type: 'loadFinished', ticket, plan };
}

export function* checkFile(s: SessionState): Generator<void, NonNullable<LoadFinished['plan']>> {
  const { plan } = yield* prepare(s);
  const needs = yield* startNeedsSteps(s, plan.lines);
  return { ...plan, startModes: { needs, modes: [], written: false } };
}

/** Only this runner owns the iterator. Neither a transition nor a snapshot sees partial output. */
export class LoadRunner {
  #active: LoadTicket | undefined;
  readonly #clock: SessionClock;
  readonly #state: () => SessionState;
  readonly #dispatch: (event: Finished) => void;

  constructor(clock: SessionClock, state: () => SessionState, dispatch: (event: Finished) => void) {
    this.#clock = clock;
    this.#state = state;
    this.#dispatch = dispatch;
  }

  observe(): void {
    const state = this.#state();
    const ticket = state.job?.check;
    if (ticket === this.#active) return;
    this.#active = ticket;
    if (!ticket || !ownsCheck(state, ticket)) return;
    const work = checkSteps(state, ticket);
    const current = () => this.#active === ticket && ownsCheck(this.#state(), ticket);
    const schedule = () => {
      if (this.#clock.postTask) this.#clock.postTask(run);
      else this.#clock.setTimeout(run, 0);
    };
    const run = () => {
      if (!current()) return;
      let result;
      try {
        result = advance(work, this.#clock);
      } catch {
        result = ticket.purpose === 'modes'
          ? { type: 'modesFinished', ticket, needs: null } as const
          : { type: 'loadFinished', ticket, plan: null } as const;
      }
      if (!current()) return;
      if (result === undefined) schedule();
      else this.#dispatch({ ...result, at: this.#clock.now() });
    };
    schedule();
  }
}

/** Check every physical line and inner checkpoint. Fixed-cost passes over
 * parsed records checkpoint in groups of 64 to avoid per-record clock reads. */
function advance(work: ReturnType<typeof checkSteps>, clock: SessionClock) {
  const deadline = clock.now() + 5;
  for (let i = 0; i < 4096; i++) {
    const step = work.next();
    if (step.done) return step.value;
    if (clock.now() >= deadline) break;
  }
  return undefined;
}
