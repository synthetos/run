import { harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';
import { expect, it, vi } from 'vitest';
import { EventLog } from '../src/eventLog.ts';
import { TranscriptReader } from '../src/session/transcript.ts';

function setup() {
  const queue: (() => void)[] = [];
  const wire = new EventLog(0);
  for (let i = 0; i < 512; i++) wire.rx(i, Uint8Array.of(i));
  let current = wire;
  const reader = new TranscriptReader({
    now: () => 0, postTask: fn => queue.push(fn),
    setTimeout: () => { throw new Error('expected postTask'); }, clearTimeout() {},
  }, () => current);
  return { reader, wire, queue, replace: () => { current = new EventLog(0); } };
}

it('counts without reading or copying and exports only the captured tail', async () => {
  const { reader, wire } = setup();
  const expected = wire.toJsonl().trimEnd().split('\n').slice(-200).join('\n') + '\n';
  const parts = vi.spyOn(wire, 'parts');
  const copy = vi.spyOn(wire, 'events');
  const size = await reader.read('count');
  expect(size).toEqual({ ok: true, cursor: 1, events: 512, jsonl: '' });
  expect(parts).not.toHaveBeenCalled();
  wire.tx(777, Uint8Array.of(42));
  expect(await reader.read(1)).toEqual({ ok: true, events: 200, jsonl: expected });
  expect(copy).not.toHaveBeenCalled();
  await reader.read('count');
  expect(await reader.read(1)).toMatchObject({ ok: false });
});

it('bounds one huge event and cancels without returning a partial transcript', async () => {
  const { reader, wire, queue } = setup();
  wire.rx(600, new Uint8Array(1024 * 1024).fill(250));
  expect([...wire.parts(512, 513)].length).toBeGreaterThan(256);
  expect([...wire.parts(0, wire.count)].join('')).toBe(wire.toJsonl());
  await reader.read('count');
  const pending = reader.read(1);
  reader.interrupt();
  queue.shift()!();
  expect(await pending).toEqual({ ok: false, reason: 'Saving stopped because of Pause or Stop. Save again.' });
});

it('refuses both count and export after truncation', async () => {
  const { reader, wire } = setup();
  wire.rx(600, new Uint8Array(8 * 1024 * 1024));
  expect(await reader.read('count')).toMatchObject({ ok: false });
  expect(await reader.read()).toMatchObject({ ok: false });
});

it.each(['feedhold', 'stopJob'] as const)('%s interrupts an in-flight full export', async intent => {
  const h = harness('en');
  void h.session.connect(PORT);
  await h.run(3000);
  for (let i = 0; i < 140; i++) {
    h.session.read(['posx']);
    await h.run(100);
  }
  const pending = h.session.transcript.read();
  h.session[intent]();
  await h.run(50);
  expect(await pending).toMatchObject({ ok: false, reason: 'Saving stopped because of Pause or Stop. Save again.' });
});

it('rejects the old cursor if a different wire exists at read time', async () => {
  const { reader, replace } = setup();
  await reader.read('count');
  replace();
  expect(await reader.read(1)).toEqual({ ok: false, reason: 'The transcript is no longer available.' });
});

it('drops an in-progress export when the wire changes between tasks', async () => {
  const { reader, wire, queue, replace } = setup();
  wire.rx(600, new Uint8Array(1024 * 1024));
  const pending = reader.read();
  replace();
  queue.shift()!();
  await Promise.resolve();
  expect(queue).toHaveLength(0);
  expect(await pending).toEqual({ ok: false, reason: 'The transcript is no longer available.' });
});

it('refuses a transcript count before the first port opens', async () => {
  const { session } = harness('en');
  expect(await session.transcript.read('count')).toEqual({ ok: false, reason: 'no port has been opened in this session' });
});

it('reports an encoding failure without exposing a partial transcript or the error detail', async () => {
  const h = harness('en');
  void h.session.connect(PORT);
  await h.run(3000);
  const parts = vi.spyOn(EventLog.prototype, 'parts').mockImplementationOnce(function* () {
    yield 'partial';
    throw new Error('private wire bytes');
  });
  try {
    expect(await h.session.transcript.read()).toEqual({ ok: false, reason: 'Transcript export failed.' });
  } finally {
    parts.mockRestore();
  }
});

it('yields at the transcript time budget even for a short log and lets Pause interrupt', async () => {
  const h = harness('en');
  void h.session.connect(PORT);
  await h.run(3000);
  const tasks: (() => void)[] = [];
  Object.assign(h.clock, { postTask: (task: () => void) => tasks.push(task) });
  const now = h.clock.now();
  const time = vi.spyOn(h.clock, 'now').mockReturnValueOnce(now).mockReturnValueOnce(now + 5);
  const pending = h.session.transcript.read();
  time.mockRestore();
  expect(tasks).toHaveLength(1);
  h.session.feedhold();
  tasks.shift()!();
  expect(await pending).toEqual({ ok: false, reason: 'Saving stopped because of Pause or Stop. Save again.' });
});
