import { expect, it } from 'vitest';
import { decode, encode } from '../src/index.ts';

it('round trips exact nonce bytes and variable records using byte lengths', () => {
  const nonce = Array.from({ length: 32 }, (_, i) => i);
  for (const [from, value, wire] of [
    ['phone', { id: 32, nonce }, [2, 32, ...nonce]],
    ['pc', { id: 81, length: 2, pcName: 'é' }, [2, 81, 2, 0, 195, 169]],
  ] as const) {
    const encoded = Uint8Array.from(wire);
    expect(encode(from, value, 7)).toEqual(encoded);
    expect(decode(from, encoded, 7)).toEqual(value);
    expect(decode(from, encoded.slice(1), 7)).toBeNull();
    expect(decode(from, Uint8Array.of(...wire, 0), 7)).toBeNull();
  }
});

it('refuses retired examples and reserved path data even with valid old payloads', () => {
  for (const wire of ['02f0020300f6fffffffeffffff', '02f178563412efcdab9001', '02f2341201', '02f3341202', '0261010000000000020000ff']) {
    for (const side of ['pc', 'phone']) expect(decode(side, Buffer.from(wire, 'hex'), 7)).toBeNull();
  }
  expect(encode('pc', { id: 81, length: 49, pcName: 'a'.repeat(49) }, 7)).toBeNull();
});

it('checks both SDP directions, byte counts, part bounds and single-record candidates', () => {
  for (const [side, id] of [['pc', 84], ['phone', 37]] as const) {
    const kind = id === 84 ? 1 : 2;
    const signal = { id, negotiation: 1, kind, part: 0, parts: 1, length: 5, text: 'v=0\r\n' };
    const wire = Uint8Array.of(2, id, 1, 0, kind, 0, 1, 5, 0, 118, 61, 48, 13, 10);
    expect(encode(side, signal, 7)).toEqual(wire);
    expect(decode(side, wire, 7)).toEqual(signal);
    for (const patch of [{ part: 1 }, { negotiation: 0 }, { length: 4 }, { kind: 3 }, { kind: 4 },
      { kind: 3 - kind }, { parts: 4 },
      { text: 'v=0\t ' }, { text: 'v=0é' }, { text: 'v=0\x7f ' },
      { kind: 3, text: 'hello', parts: 2 }, { kind: 3, length: 513, text: 'x'.repeat(513) }]) {
      expect(encode(side, { ...signal, ...patch }, 7)).toBeNull();
    }
    for (const [at, v] of [[5, 1], [4, 3], [10, 0], [10, 128]] as const) {
      const changed = wire.slice();
      changed[at] = v;
      expect(decode(side, changed, 7)).toBeNull();
    }
  }
});

it('rejects invalid UTF-8, controls, BOM, mismatched byte counts and invalid arrays', () => {
  for (const bytes of [[0], [127], [194, 128], [192, 128], [239, 187, 191], [237, 160, 128]]) {
    expect(decode('pc', Uint8Array.of(2, 81, bytes.length, 0, ...bytes), 7)).toBeNull();
  }
  for (const length of [-1, 0.5, null, 1990]) {
    expect(encode('pc', { id: 81, length, pcName: '' }, 7)).toBeNull();
  }
  for (const pcName of ['é', '\ud800', '\0', 'AB', 12]) {
    expect(encode('pc', { id: 81, length: 1, pcName }, 7)).toBeNull();
  }
  for (const nonce of [[], null, Array(32), [...Array<number>(31).fill(1), -1]]) {
    expect(encode('phone', { id: 32, nonce }, 7)).toBeNull();
  }
});
