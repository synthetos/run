import { expect, it } from 'vitest';
import { machineLockName } from '../src/machine-worker/stopChannel.ts';
import { StopHistory } from '../src/machine-worker/stopHistory.ts';
import { Link } from './support/link.ts';
import { scenario } from './support/scenario.ts';
import { Timeline } from './support/timeline.ts';
import { pauseRequest, StopBoard } from './support/stopBoard.ts';

it('P32 simultaneous arrivals share one pending write per machine with independent completion', () => {
  for (const order of ['first', 'last'] as const) {
    const sim = new Timeline(713, order);
    const a = new StopBoard(sim, 'A', 5);
    const b = new StopBoard(sim, 'B', 12);
    const op = Uint8Array.of(1, 1);
    new Link(sim, 'port', 'A', a.receive).send(op);
    new Link(sim, 'broadcast', 'A', a.receive).send(op);
    new Link(sim, 'broadcast', 'B', b.receive).send(op);
    sim.advance(0);
    expect([a.admissions, b.admissions]).toEqual([1, 1]);
    expect([a.writes, b.writes]).toEqual([0, 0]);
    sim.advance(1);
    expect([a.writes, b.writes]).toEqual([1, 1]);
    expect([a.receipts.length, b.receipts.length]).toEqual([0, 0]);
    sim.advance(5);
    expect(a.receipts.map(r => r.machine)).toEqual(['synthetos-machine:A', 'synthetos-machine:A']);
    expect(b.receipts).toHaveLength(0);
    sim.advance(7);
    expect(b.receipts).toMatchObject([{ machine: 'synthetos-machine:B', accepted: true }]);
    expect([a.writes, b.writes]).toEqual([1, 1]);
  }
});

// Offline model only. The first broadcast is delayed, not repeated. Serial
// effects are counted independently of the receiver's replay bookkeeping.
function race(seed: number, late: 'broadcast' | 'port', shared: boolean) {
  const effects: string[] = [];
  scenario(seed, ['pause', 'resume', 'deliver', 'new-session'], sim => {
    const a = new StopHistory();
    const b = new StopHistory();
    const portHistory = shared ? a : new StopHistory();
    let resumed = false;
    let held = false;
    const receive = (history: StopHistory, board: string) => (bytes: Uint8Array) => {
      const request = pauseRequest(bytes);
      const answer = history.begin(request, machineLockName(board, ''), ack => {
        if (ack.id !== request.id || !ack.accepted) throw new Error('incorrect receipt');
      });
      if (!answer) return;
      answer(true);
      effects.push(board);
      if (board !== 'A') return;
      if (resumed && bytes[0] === 1) throw Object.assign(new Error('paused again'), { code: 'late-pause' });
      held = true;
    };
    const port = new Link(sim, 'port', 'A', receive(portHistory, 'A'));
    const broadcast = new Link(sim, 'broadcast', 'A', receive(a, 'A'));
    const second = new Link(sim, 'other tab', 'B', receive(b, 'B'));
    return action => {
      if (action === 'pause') {
        const operation = Uint8Array.of(1, 1);
        port.send(operation, { delay: late === 'port' ? 50 : 1 });
        broadcast.send(operation, { delay: late === 'broadcast' ? 50 : 1 });
        second.send(operation, { delay: 2 });
      }
      if (action === 'resume') {
        sim.advance(10);
        if (held) {
          resumed = true;
          held = false;
        }
      }
      if (action === 'deliver') sim.advance(50);
      if (action === 'new-session') {
        port.send(Uint8Array.of(2, 1));
        sim.advance(0);
      }
    };
  });
  return effects;
}

it.each(['broadcast', 'port'] as const)('P32 a late first %s copy cannot pause A after Resume', late => {
  // Keep the revision 2 counterexample executable alongside the proposed invariant.
  expect(() => race(713, late, false)).toThrow('late-pause seed=713 trace=["pause","resume","deliver"]');
  for (let seed = 0; seed < 64; seed++) expect(race(seed, late, true)).toEqual(['A', 'B', 'A']);
});
