import type { SessionClock } from '../sessionExecutor.ts';
import type { SessionState, LoadFinished } from '../types.ts';
import { startNeedsSteps } from '../jobModes.ts';
import { prepare } from './prepare.ts';
import type { LoadTicket } from './loadTicket.ts';

export function ownsCheck(s: SessionState, ticket: LoadTicket): boolean {
  return ticket.purpose === 'load' && s.epoch === ticket.epoch && s.job?.phase === 'loading'
    && s.job.check === ticket && s.job.source === ticket.source;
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
  readonly #dispatch: (event: LoadFinished) => void;

  constructor(clock: SessionClock, state: () => SessionState, dispatch: (event: LoadFinished) => void) {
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
    const work = checkFile(state);
    const current = () => this.#active === ticket && ownsCheck(this.#state(), ticket);
    const schedule = () => {
      if (this.#clock.postTask) this.#clock.postTask(run);
      else this.#clock.setTimeout(run, 0);
    };
    const run = () => {
      if (!current()) return;
      let plan: LoadFinished['plan'] | undefined;
      try {
        plan = advance(work, this.#clock);
      } catch {
        plan = null;
      }
      if (!current()) return;
      if (plan === undefined) schedule();
      else this.#dispatch({ type: 'loadFinished', ticket, at: this.#clock.now(), plan });
    };
    schedule();
  }
}

/** Check every physical line and inner checkpoint. Fixed-cost passes over
 * parsed records checkpoint in groups of 64 to avoid per-record clock reads. */
function advance(work: ReturnType<typeof checkFile>, clock: SessionClock) {
  const deadline = clock.now() + 5;
  for (let i = 0; i < 4096; i++) {
    const step = work.next();
    if (step.done) return step.value;
    if (clock.now() >= deadline) break;
  }
  return undefined;
}
