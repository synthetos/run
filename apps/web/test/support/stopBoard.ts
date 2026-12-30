import { machineLockName, parseStopRequest, type StopAck } from '../../src/machine-worker/stopChannel.ts';
import { StopHistory } from '../../src/machine-worker/stopHistory.ts';
import type { Timeline } from './timeline.ts';

// The fake link carries two small scenario labels, never real wire bytes.
export function pauseRequest(bytes: Uint8Array) {
  const [session, op] = bytes;
  if (!session || !op) throw new Error('missing identity');
  const id = 'p.' + session.toString(16).padStart(16, '0') + '.' + op;
  const request = parseStopRequest({ v: 1, kind: 'stop-request', action: 'pause', id });
  if (!request) throw new Error('request rejected');
  return request;
}

// One worker lifetime. Both routes enter the same real history. Serial handoff
// and completion use distinct events so tests can stall one board independently.
export class StopBoard {
  readonly receipts: StopAck[] = [];
  admissions = 0;
  writes = 0;
  readonly receive: (bytes: Uint8Array) => void;

  constructor(sim: Timeline, board: string, latency: number) {
    const history = new StopHistory();
    const machine = machineLockName(board, '');
    this.receive = bytes => {
      const answer = history.begin(pauseRequest(bytes), machine, ack => this.receipts.push(ack));
      if (!answer) return;
      this.admissions++;
      sim.after(board, 1, () => {
        this.writes++;
        sim.complete('serial/' + board, board, latency, () => answer(true));
      });
    };
  }
}
