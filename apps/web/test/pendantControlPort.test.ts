import { expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { parseStopRequest } from '../src/machine-worker/stopChannel.ts';
import { parseRequest } from '../src/machine-worker/rpc.ts';
import { pack } from '../../../packages/pendant-wire/src/packing.ts';
import { bindControlPort, controlPort } from '../src/machine-worker/pendant/port.ts';

const session = '01'.repeat(16);
const open = { kind: 'open', session, pendantId: 'ab'.repeat(8), n: 1, clientKind: 2, features: 5, choices: 1 };
const path = { kind: 'path', session, pathGen: 1, direct: true, relay: true };
const keep = { id: 1, probe: 0, tickSeq: 0, challenge: [0, 0] };
const close = { kind: 'close', session, reason: 1 } as const;
const mark = { kind: 'mark', n: 0xffffffff };
const page = { kind: 'page', event: 'freeze' };
function frame(row: unknown) {
  const bytes = pack({ from: 'phone', channel: 'rt', features: 5, axes: 7 }, [row]);
  if (!bytes) throw new Error('bad fixture');
  return { kind: 'records', session, channel: 'rt', pathGen: 1, bytes };
}

it('decodes only entire phone batches for the bound session, without exposing bytes', () => {
  const receive = vi.fn();
  const port = controlPort(receive);
  const packet = frame(keep);
  expect(port.accept(packet)).toBe(false);
  for (const value of [mark, page, open, path, packet, close]) expect(port.accept(value)).toBe(true);
  packet.bytes.fill(0);
  expect(receive.mock.calls.map(c => c[0])).toEqual([mark, page, open, path,
    { kind: 'records', session, channel: 'rt', pathGen: 1, records: [keep] }, close]);
  expect(port.accept(frame(keep))).toBe(false);
  port.dispose();
  expect(port.accept(open)).toBe(false);
});

it('rejects extra, missing, inherited and invalid fields before any delivery', () => {
  const receive = vi.fn();
  const port = controlPort(receive);
  const packet = frame(keep);
  for (const value of [mark, page, open, path, packet, close]) {
    expect(parseRequest(value)).toBeNull();
    expect(parseStopRequest(value)).toBeNull();
    for (const key of Object.keys(value)) {
      const copy = { ...value } as Record<string, unknown>;
      delete copy[key];
      expect(port.accept(copy)).toBe(false);
    }
    expect(port.accept({ ...value, source: 'page' })).toBe(false);
    expect(port.accept(Object.create(value))).toBe(false);
    expect(port.accept(value)).toBe(true);
  }
  for (const patch of [{ n: 0 }, { n: NaN }, { session: 'x' }, { pendantId: 'device' },
    { clientKind: 1 }, { clientKind: 4 }, { features: 2 }, { choices: 1024 }]) {
    expect(port.accept({ ...open, ...patch })).toBe(false);
  }
  expect(port.accept({ ...mark, n: 2 ** 32 })).toBe(false);
  expect(port.accept({ ...page, event: 'hidden' })).toBe(false);
  expect(receive).toHaveBeenCalledTimes(6);
});

it('refuses malformed batches, channel changes, session records and unselected features', () => {
  const receive = vi.fn();
  const port = controlPort(receive);
  port.accept({ ...open, clientKind: 3, features: 0 });
  const packet = { ...frame(keep), channel: 'relay', pathGen: 0 };
  const corrupt = packet.bytes.slice();
  corrupt[63] = 1;
  for (const value of [open, { ...path, relay: 1 }, { ...close, reason: 9 },
    { ...packet, bytes: corrupt }, { ...packet, bytes: new Uint8Array(2048) },
    { ...packet, channel: 'other' }, { ...packet, bytes: frame({ id: 35, probe: 0 }).bytes },
    { ...packet, bytes: frame({ id: 4, opId: 1, action: 2, target: 0, machine: 1 }).bytes }]) {
    expect(port.accept(value)).toBe(false);
  }
  expect(port.accept(packet)).toBe(true);
  expect(port.accept({ ...packet, channel: 'rt' })).toBe(false);
  expect(port.accept({ ...packet, bytes: frame({ id: 4, opId: 2, action: 1, target: 0, machine: 1 }).bytes })).toBe(true);
  expect(receive).toHaveBeenCalledTimes(3);
});

it('accepts at most four different pairs and rejects arbitrary structured data', () => {
  const receive = vi.fn();
  const port = controlPort(receive);
  for (let i = 0; i <= 4; i++) {
    const id = String(i).repeat(32);
    expect(port.accept({ ...open, session: id, pendantId: id.slice(0, 16) })).toBe(i < 4);
    if (i === 0) expect(port.accept({ ...open, pendantId: id.slice(0, 16) })).toBe(false);
  }
  fc.assert(fc.property(fc.anything(), input => !port.accept(input)));
  expect(receive).toHaveBeenCalledTimes(4);
});

it('only binds the supplied port, drops malformed messages and stops on teardown', async () => {
  const { port1, port2 } = new MessageChannel();
  const receive = vi.fn();
  const link = bindControlPort(port1, receive);
  try {
    port2.postMessage({ ...open, clientKind: 1 });
    port2.postMessage(open);
    await vi.waitFor(() => expect(receive).toHaveBeenCalledOnce());
    const answer = new Promise(resolve => { port2.onmessage = e => resolve(e.data); });
    link.post(close);
    expect(await answer).toEqual(close);
    link.dispose();
    expect(port1.onmessage).toBeNull();
    expect(link.post(close)).toBe(false);
  } finally {
    link.dispose();
    port2.close();
  }
});

it('fuzzes the port after a real open, including padded frames and extra fields', () => {
  const receive = vi.fn();
  const port = controlPort(receive);
  expect(port.accept(open)).toBe(true);
  const packet = frame(keep);
  fc.assert(fc.property(fc.uint8Array({ minLength: 2, maxLength: 1991 }), data => {
    // Reserved record id, even if the rest has the shape of a padded frame.
    data[1] = 255;
    return !port.accept({ ...packet, bytes: data }) && !port.accept({ ...packet, payload: data });
  }));
  expect(receive).toHaveBeenCalledOnce();
});
