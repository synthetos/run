/**
 * Start waits for the record of the job (jobRecords.ts) before the session hears of it, so no line can go out with
 * the record still on its way to the disk. The wait is short: a store that refuses or hangs does not keep the job
 * from starting. A stop request pressed meanwhile acts at once, as always, and the job then does not start.
 */
import type { SessionClock, SessionState } from '@synthetos/machine';
import type { JobRecords } from './jobRecords.ts';
import { refusal, type MachineReply, type MachineRequest } from './rpc.ts';

/** How long Start waits for the store. */
export const RECORD_WAIT_MS = 500;

interface Session {
  readonly state: SessionState;
  /** Counts every Pause, Stop job and Spindle off, from this page or any other. */
  readonly homeCheck: { readonly stops: number };
}

type Records = Pick<JobRecords, 'expect' | 'decided'>;

const NOT_STARTED = 'The job did not start.';
/** What still goes through while Start waits: notes, and the requests that only end something. */
const PASSES: ReadonlySet<string> = new Set(['lineModeMemory', 'jogRelease', 'spindleOff', 'coolantOff']);

export class JobStart {
  readonly #records: Records;
  readonly #clock: SessionClock;
  #waiting = false;

  constructor(records: Records, clock: SessionClock) {
    this.#records = records;
    this.#clock = clock;
  }

  /** The person has pressed Start: nothing that moves the machine or changes the job or the board comes between. */
  refuse(request: MachineRequest): MachineReply | null {
    if (!this.#waiting) return null;
    const blocked = request.kind === 'motion' || request.kind === 'job' ? !PASSES.has(request.command.op) : request.kind === 'settingWrite' || request.kind === 'flash';
    return blocked ? refusal(request.kind, 'denied', 'This job is already running.') : null;
  }

  /** `pressed` is the count of stops when Start was pressed, when the page waited before asking. */
  async run(session: Session, send: () => MachineReply | Promise<MachineReply>, pressed?: number): Promise<MachineReply> {
    const before = session.state;
    const stops = session.homeCheck.stops;
    if (pressed !== undefined && pressed !== stops) return refusal('job', 'denied', NOT_STARTED);
    // Nothing to start: the session says why, and there is nothing to record.
    if (!before.identity || !before.base.startsWith('IDLE_') || before.job === null) return send();
    this.#waiting = true;
    let reply: MachineReply | null = null;
    try {
      await this.#stored(before.identity.id ?? '');
      const { epoch, job } = session.state;
      const same = session.homeCheck.stops === stops && epoch === before.epoch && job?.id === before.job.id;
      reply = same ? await send() : refusal('job', 'denied', NOT_STARTED);
      return reply;
    } finally {
      this.#waiting = false;
      this.#records.decided(session.state, reply?.ok === true);
    }
  }

  #stored(id: string): Promise<void> {
    return new Promise(resolve => {
      const timer = this.#clock.setTimeout(resolve, RECORD_WAIT_MS);
      void this.#records.expect(id).then(() => { this.#clock.clearTimeout(timer); resolve(); });
    });
  }
}
