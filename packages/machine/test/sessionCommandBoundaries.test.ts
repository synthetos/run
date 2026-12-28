import { expect, it } from 'vitest';
import { EventLog } from '../src/eventLog.ts';
import { SessionCommands } from '../src/session/sessionCommands.ts';
import { snapshotOf } from '../src/session/snapshot.ts';
import { TranscriptReader } from '../src/session/transcript.ts';
import type { SessionIntent } from '../src/session/types.ts';
import { harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** Hold the command boundary still so a new opening can replace an old one in a single notification. */
class Commands extends SessionCommands {
  readonly sim = harness('en');
  readonly wire = new EventLog(0, { maxBytes: 4 });
  readonly transcript = new TranscriptReader(this.sim.clock, () => this.wire);
  state = this.sim.session.state;
  readonly sent: SessionIntent[] = [];

  get snapshot() { return snapshotOf(this.state); }
  protected dispatch(): never { throw new Error('unexpected dispatch'); }
  protected decide(request: SessionIntent) {
    this.sent.push(request);
    if (request.intent === 'connect') this.state = { ...this.state, epoch: 1, base: 'PORT_REQUEST' };
    return { allowed: true } as const;
  }

  opening(epoch: number) {
    this.state = { ...this.state, epoch, base: 'OPENING' };
    this.notify();
  }
}

it('abandons the first connect even if the replacement epoch is also opening', async () => {
  const session = new Commands();
  const pending = session.connect(PORT);
  session.opening(1);
  expect(await Promise.race([pending, 'pending'])).toBe('pending');
  session.opening(2);
  expect(await Promise.race([pending, 'pending'])).toEqual({
    ok: false, code: 'open-failed', reason: 'the connection attempt was abandoned',
  });
});

it('queues the tokens supplied at read time even when the caller reuses its array', () => {
  const session = new Commands();
  const tokens = ['xvm', 'yvm'];
  session.read(tokens);
  tokens.splice(0, 2, 'zvm');
  expect(session.sent).toEqual([{ intent: 'read', tokens: ['xvm', 'yvm'] }]);
});

it('exports the number of events, not bytes, at the exact transcript limit', () => {
  const session = new Commands();
  expect(session.exportTranscript()).toEqual({ ok: true, events: 0, jsonl: '' });
  session.wire.tx(1, Uint8Array.of(33));
  session.wire.rx(2, Uint8Array.of(1, 2, 3));
  expect(session.exportTranscript()).toEqual({ ok: true, events: 2, jsonl: session.wire.toJsonl() });
  session.wire.rx(3, Uint8Array.of(4));
  expect(session.exportTranscript()).toMatchObject({ ok: false });
});
