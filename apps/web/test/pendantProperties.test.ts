import { expect, it } from 'vitest';
import { parseStopRequest } from '../src/machine-worker/stopChannel.ts';
import { StopHistory } from '../src/machine-worker/stopHistory.ts';
import { Timeline } from './support/timeline.ts';

// Offline reference behavior only. No port, channel or controller is opened.
const identity = (nonce: string, op: number) => 'p.' + nonce + '.' + op;
const nonce = '0011223344556677';

it('P30 posts one parser-compatible request only for a confirmed session’s first Pause', () => {
  const sent: unknown[] = [];
  let highestPosted = 0;
  const post = (live: boolean, action: string, op: number) => {
    if (!live || action !== 'pause') return;
    const id = identity(nonce, op);
    if (op <= highestPosted) return;
    highestPosted = op;
    sent.push({ v: 1, kind: 'stop-request', action, id });
  };
  post(false, 'pause', 99);
  expect(sent).toEqual([]);
  post(true, 'stopJob', 2);
  post(true, 'pause', 1);
  post(true, 'pause', 1);
  post(true, 'pause', 3);
  post(true, 'pause', 2);
  expect(sent.map(parseStopRequest)).toEqual([
    { v: 1, kind: 'stop-request', action: 'pause', id: 'p.0011223344556677.1' },
    { v: 1, kind: 'stop-request', action: 'pause', id: 'p.0011223344556677.3' },
  ]);
});

it('P32 a late first broadcast after revocation can only pause, once per worker lifetime and retained identity', () => {
  let history = new StopHistory();
  const receive = (id: string, action = 'pause') => {
    const request = parseStopRequest({ v: 1, kind: 'stop-request', id, action });
    if (request?.action !== 'pause') return false;
    const answer = history.begin(request, 'synthetos-machine:A', () => {});
    if (!answer) return false;
    answer(true);
    return true;
  };
  const id = identity(nonce, 1);
  expect(receive(id, 'resume')).toBe(false);
  expect(receive(id, 'stopJob')).toBe(false);
  expect(receive(id)).toBe(true);
  expect(receive(id)).toBe(false);
  for (let i = 2; i <= 1024; i++) receive(identity(nonce, i));
  expect(receive(id)).toBe(false);
  receive(identity(nonce, 1025));
  expect(receive(id)).toBe(true);
  history = new StopHistory();
  expect(receive(id)).toBe(true);
});

it('P33 a Pause below the window, a jump and a conflicting repeat still reach the Pause history', () => {
  for (const op of [1, 2, 1025, 2049, 2050]) {
    const actions: string[] = [];
    const highest = 1025;
    const records = new Map([[highest, 'stopJob']]);
    const history = new StopHistory();
    const receipts: boolean[] = [];
    const pause = () => {
      const request = { v: 1, kind: 'stop-request', action: 'pause', id: identity(nonce, op) } as const;
      const answer = history.begin(request, 'synthetos-machine:A', ack => receipts.push(ack.accepted === true));
      if (!answer) return;
      actions.push('pause');
      answer(true);
    };
    const receive = (action: string) => {
      const prior = records.get(op);
      if (op > highest + 1024 || (prior && prior !== action)) {
        pause();
        actions.push('close');
        return;
      }
      if (action !== 'pause' && op <= highest - 1024) actions.push('expired');
      else if (action === 'pause') pause();
      else actions.push(action);
    };
    receive('pause');
    expect(actions).toEqual(op === 1025 || op === 2050 ? ['pause', 'close'] : ['pause']);
    // Resume then a late channel copy. Both receipts, only one write.
    actions.push('resume');
    pause();
    expect(receipts).toEqual([true, true]);
    expect(actions.at(-1)).toBe('resume');
    if (op === 1) {
      receive('stopJob');
      expect(actions.at(-1)).toBe('expired');
    }
  }
});

it('P31 pending and running gestures stay dead across general stops even with a fresh echo', () => {
  for (const kind of ['wheel', 'hold']) {
    for (const pending of [true, false]) {
      const gate = new GestureModel();
      gate.arm(1);
      gate.frame(1, pending ? 0 : gate.g, kind);
      expect(gate.running).toBe(pending ? 0 : 1);
      expect(gate.owed).toBe(!pending && kind === 'wheel' ? 1 : 0);
      gate.generalStop('broadcast');
      expect(gate.owed).toBe(0);
      expect(gate.running, kind).toBe(0);
      gate.frame(1, gate.g, kind);
      expect(gate.running, kind).toBe(0);
      gate.frame(2, gate.g, kind);
      expect(gate.running).toBe(2);
    }
  }
});

it('P31 an unseen first burst delayed across a stop needs a fresh echo before it can start', () => {
  for (const kind of ['hold', 'wheel']) {
    const gate = new GestureModel();
    const oldTick = gate.arm(1);
    gate.generalStop('broadcast');
    gate.frame(1, oldTick, kind);
    expect(gate.starts).toBe(0);
    gate.frame(1, gate.g, kind);
    expect(gate.starts).toBe(1);
  }
});

class GestureModel {
  g = 0;
  running = 0;
  armed = 0;
  starts = 0;
  #highest = 0;
  #first = new Map<number, number>();
  #through = 0;
  owed = 0;

  arm(id: number) {
    if (id <= this.#through) return this.g;
    this.armed = id;
    return ++this.g;
  }

  frame(id: number, tick: number, kind = 'hold') {
    if (id > this.#highest) {
      this.#highest = id;
      this.#first.set(id, this.g);
    }
    if (!this.armed || tick !== this.g || this.running === id || id !== this.#highest || this.#first.get(id) !== this.g) return;
    this.running = id;
    if (kind === 'wheel') this.owed = 1;
    this.starts++;
  }

  generalStop(_source: 'broadcast' | 'disarm') {
    this.release('StopMotion');
    this.g++;
  }

  release(action: 'StopMotion' | 'JogRelease', target = this.running) {
    if (action === 'JogRelease') {
      this.#highest = Math.max(this.#highest, target);
      this.#first.delete(target);
      if (this.running !== target) return;
    } else this.#first.clear();
    this.#first.delete(this.running);
    this.running = 0;
    this.owed = 0;
  }
  disarm(id: number) {
    this.#through = Math.max(id, this.#through);
    if (!this.armed || this.armed > id) return;
    this.armed = 0;
    this.generalStop('disarm');
  }
}

it('P35 ten presses 120 ms apart with 40 ms RTT start, including after a repeated old Disarm', () => {
  const sim = new Timeline(713);
  const gate = new GestureModel();
  gate.arm(1);
  gate.disarm(1);
  gate.arm(2);
  let tick = 0;
  const keep = () => {
    sim.after('out', 20, () => {
      const reply = gate.g;
      sim.after('return', 20, () => { tick = reply; });
    });
  };
  keep();
  sim.advance(40);
  const generation = gate.g;
  for (let id = 1; id <= 10; id++) {
    const echo = tick;
    sim.after('out', 20, () => {
      gate.frame(id, echo);
      const reply = gate.g;
      sim.after('return', 20, () => { tick = reply; expect(gate.running).toBe(id); });
    });
    if (id === 1) sim.after('out', 50, () => gate.disarm(1));
    sim.after('out', 80, () => {
      expect(gate.running).toBe(id);
      gate.release(id % 2 ? 'JogRelease' : 'StopMotion', id);
    });
    sim.after('keep', 70, keep);
    sim.advance(120);
    expect(gate.g).toBe(generation);
  }
  expect(gate.starts).toBe(10);
});

it('P31 a release can precede start and a delayed release cannot retire a newer touch', () => {
  const gate = new GestureModel();
  gate.arm(1);
  gate.release('JogRelease', 1);
  gate.frame(1, gate.g);
  expect(gate.starts).toBe(0);
  gate.frame(2, gate.g - 1);
  gate.frame(2, gate.g);
  gate.release('JogRelease', 1);
  expect(gate.running).toBe(2);
});
