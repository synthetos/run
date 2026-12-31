/** Workspace session: the shared executor with the full control reducer and byte gate. */
import { liftBinding, profileBinding } from './profileBinding.ts';
import { SessionExecutor, type MachineSessionOptions } from './sessionExecutor.ts';
import { workspaceRuntime } from './workspaceRuntime.ts';
import { assertWorkspaceFeatures } from './workspaceFeatureContract.ts';
import { workspaceReducerFeatures } from './workspaceReducerFeatures.ts';
import type { OverrideRequest } from './overrides/model.ts';
import type { LoadTicket } from './job/loadTicket.ts';
import { PageWatch } from './pageWatch.ts';
import { jobActive } from './jobState.ts';
import { LoadRunner } from './job/loadRunner.ts';
import type { StopOrigin, StopSource } from './stopLift/types.ts';
import type { SessionIntent, SessionEvent } from './types.ts';
import type { Decision } from '@synthetos/safety';
export { escape } from './sessionExecutor.ts';
export type { ConnectOutcome, LogEntry, MachineSessionOptions, SessionClock, TranscriptExport } from './sessionExecutor.ts';

type StopIntent = 'stopJob' | 'feedhold' | 'spindleOffNow';

/** Only Stop job says where it was pressed. */
function stopRequest(intent: StopIntent, from: StopSource | undefined): SessionIntent {
  if (intent === 'stopJob') return { ...from, intent };
  return intent === 'feedhold' ? { intent } : { intent: 'spindleOffNow' };
}

export class MachineSession extends SessionExecutor {
  readonly #page: PageWatch;
  #watching = false;

  watchPage(): (epoch: number, sequence: number, visible: boolean) => void {
    this.#watching = true;
    this.#page.sync(this.state.epoch, this.state.fault === null && jobActive(this.state));
    this.beforeLine = () => this.#page.check();
    return (epoch, sequence, visible) => {
      const wasVisible = this.#page.visible;
      this.#page.pulse(epoch, sequence, visible);
      if (wasVisible && !this.#page.visible && this.state.motion?.jog?.remainingMm === null) {
        this.request({ intent: 'feedhold', release: true });
      }
    };
  }

  protected override decide(request: SessionIntent): Decision {
    return super.decide(request, !this.#watching || this.#page.visible);
  }

  readonly #checks: LoadRunner;
  #reply?: { ticket: LoadTicket; resolve: (decision: Decision) => void } | undefined;
  constructor(options: MachineSessionOptions) {
    assertWorkspaceFeatures(workspaceReducerFeatures);
    super(options, workspaceRuntime);
    this.#page = new PageWatch(options.clock, at => this.dispatch({ type: 'pageSilent', at }));
    this.#checks = new LoadRunner(options.clock, () => this.state, event => {
      if (event.type !== 'intent') return this.dispatch(event);
      const reply = this.#reply;
      this.#reply = undefined;
      const decision = this.request(event.request);
      reply?.resolve(decision);
    });
  }

  protected override dispatch(event: SessionEvent): void {
    this.#page.check();
    const writing = this.state.writing;
    if (writing?.offWrite && event.type === 'lineWritten' && event.seq === writing.seq && event.epoch === this.state.epoch) {
      this.#offWrites.get(writing.offWrite)?.(true);
    }
    super.dispatch(event);
    if (this.#watching) this.#page.sync(this.state.epoch, this.state.fault === null && jobActive(this.state));
    this.#checks.observe();
    if (this.#reply && this.#reply.ticket !== this.state.job?.check) {
      this.#reply.resolve({ allowed: false, reason: 'The check was interrupted.', remedy: 'Check the machine before resuming.', citation: 'SAFETY §4.4a' });
      this.#reply = undefined;
    }
  }

  /** The worker replies only after a changed-Z replay has made its final decision. */
  resumeChecked(request: Extract<SessionIntent, { intent: 'resume' }>): Decision | Promise<Decision> {
    const decision = this.request(request);
    const ticket = this.state.job?.check;
    if (!decision.allowed || ticket?.purpose !== 'resume') return decision;
    return new Promise(resolve => { this.#reply = { ticket, resolve }; });
  }

  setOverride(override: OverrideRequest): Decision {
    const request: SessionIntent & { readonly override: OverrideRequest } = { intent: 'jobRuntime', override };
    return this.request(request);
  }
  /** Pause: `!` (SAFETY §4.4). Allowed whenever the port is open. */
  feedhold(): Decision {
    return this.request({ intent: 'feedhold' });
  }

  /** Phase 1 / READ_ONLY: `!` plus "Use your E-stop" (SAFETY §4.4). */
  stopJob(origin?: StopOrigin, press?: string): Decision {
    return this.request({ intent: 'stopJob', ...(origin === undefined ? {} : { origin }), ...(press === undefined ? {} : { press }) });
  }

  readonly #offWrites = new WeakMap<object, (done: boolean) => void>();

  /** Idle Spindle off queues M5 and M9 instead of a realtime byte. Wait for both transport completions. */
  #pendingOff(): object[] {
    return [this.state.writing, ...this.state.queue].flatMap(line => line?.offWrite ? [line.offWrite] : []);
  }

  #sameLink(epoch: number): boolean {
    return this.state.epoch === epoch && !this.state.overlays.includes('LOST');
  }

  /** Delivery only. Physical standstill is verified separately by the polled sequence. */
  async stopWritten(intent: StopIntent = 'stopJob',from?: StopSource): Promise<boolean | 'not-needed'> {
    const before = this.realtimeWrite;
    const { epoch, overlays, job } = this.state;
    const prior = new Set(this.#pendingOff());
    const decision = this.request(stopRequest(intent, from));
    const issued = this.realtimeWrite;
    const checking = job?.phase === 'checking' || job?.phase === 'preparing';
    if (!decision.allowed || overlays.includes('LOST')) return false;
    const off = this.#pendingOff().filter(key => !prior.has(key));
    if (off.length === 2) {
      await Promise.all(off.map(key => new Promise<boolean>(resolve => this.#offWrites.set(key, resolve))));
      return this.#sameLink(epoch);
    }
    if (checking && this.state.job?.phase === 'stopped' && issued === before) return 'not-needed';
    return issued !== before && issued !== null &&
      await issued && this.#sameLink(epoch);
  }

  /** Phase 1 / READ_ONLY: `!` plus "Use your E-stop" (SAFETY §4.4). */
  spindleOffNow(): Decision {
    return this.request({ intent: 'spindleOffNow' });
  }

  /**
   * Phase 3 (SAFETY §4.4a): load a job (the file text; the session sanitises it with the live board's values) or
   * unload it (null). Decided by the matrix and the session (jobs release, approved edge-next board, idle).
   */
  loadJob(job: { readonly name: string; readonly text: string; readonly c22?: boolean } | null): Decision {
    return this.request({ intent: 'loadJob', job: job === null ? null : { name: job.name, text: job.text, c22: job.c22 === true } });
  }

  /** Phase 3: start the loaded job, with the page's breakpoints and confirmations. */
  startJob(breakpoints: readonly number[], confirm: { readonly unhomed: boolean; readonly workZero: boolean; readonly spindle: boolean; readonly travel?: string | null }): Decision {
    return this.request({ intent: 'startJob', breakpoints: [...breakpoints], confirm: { ...confirm } });
  }

  readonly bindRotary = profileBinding(this, event => this.dispatch(event));

  /** The choice for the lift after Stop job on this machine and board (stopLift/chance.ts). Sends nothing. */
  readonly bindLift = liftBinding(event => this.dispatch(event));

  /** Phase 3: the page's breakpoints for the loaded job. */
  setBreakpoints(lines: readonly number[]): Decision {
    return this.request({ intent: 'jobBreakpoints', lines: [...lines] });
  }

  /**
   * Phase 3 (H77): the page's remembered line-mode value for the board on link `epoch` (0 or 1), or null when it
   * remembers none. It writes nothing by itself; a board left in line mode outside a job is put back to it.
   */
  rememberLineMode(epoch: number, remembered: number | null): void {
    this.dispatch({ type: 'lineModeMemory', epoch, remembered });
  }

}
