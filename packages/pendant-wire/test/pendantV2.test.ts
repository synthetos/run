import { expect, it } from 'vitest';
import fc from 'fast-check';
import { decode, encode } from '../src/index.ts';
import vectors from './fixtures/pendant-v2.json';

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], pair => Number.parseInt(pair, 16));

it('matches independently calculated little-endian golden bytes in both directions', () => {
  expect(vectors.valid[0]?.hex).toBe('02013412010000000000000001000000');
  for (const v of vectors.valid) {
    expect(encode(v.from, v.value, 7)).toEqual(bytes(v.hex));
    expect(decode(v.from, bytes(v.hex), 7)).toEqual(v.value);
  }
  for (const v of vectors.invalid) expect(decode(v.from, bytes(v.hex), 7)).toBeNull();
});

// Mirror the Dart single-bit sweep. A valid mutation must round trip byte for byte.
const inputs = [...vectors.valid, ...vectors.invalid];
for (let start = 0; start < inputs.length; start += 12) {
  it('checks each single-bit mutation of fixtures starting at ' + start, () => {
    for (const { from, hex } of inputs.slice(start, start + 12)) {
      const wire = bytes(hex);
      for (let at = 0; at < wire.length; at++) {
        const original = wire.at(at);
        if (original === undefined) throw new Error('missing byte');
        for (let mask = 1; mask <= 128; mask *= 2) {
          wire[at] = original ^ mask;
          const parsed = decode(from, wire, 7);
          if (parsed === null) continue;
          const copy = encode(from, parsed, 7);
          if (!copy || !Buffer.from(copy).equals(wire)) throw new Error(from + ' ' + hex + ' at ' + at + ' mask ' + mask);
        }
        wire[at] = original;
      }
    }
  });
}

// The fixture negatives are generator-derived. Pin independent boundary cases too.
it('rejects enum overflow and an invalid high limb', () => {
  expect(decode('phone', bytes('022103'), 7)).toBeNull();
  const keep = { id: 1, probe: 0, tickSeq: 1 };
  expect(encode('phone', { ...keep, challenge: [5, 0x100000000] }, 7)).toBeNull();
  expect(encode('phone', { ...keep, challenge: [5, 0] }, 7)).toEqual(bytes('02010000010000000500000000000000'));
});

const u32 = fc.integer({ min: 0, max: 0xffffffff });
const id = fc.integer({ min: 1, max: 65535 });
const valid = fc.oneof(
  fc.record({ from: fc.constant('pc'), value: fc.record({
    id: fc.constant(64), tickSeq: id, challenge: fc.tuple(u32, u32), probe: id,
  }) }),
  fc.record({ from: fc.constant('phone'), value: fc.record({
    id: fc.constant(1), probe: id, tickSeq: u32, challenge: fc.tuple(u32, u32),
  }) }),
  fc.record({ from: fc.constant('phone'), value: fc.record({ id: fc.constant(33), answer: fc.constantFrom(1, 2) }) }),
  fc.record({ from: fc.constant('pc'), value: fc.record({ id: fc.constant(83), reason: fc.integer({ min: 1, max: 8 }) }) }),
);

it('round trips the four domains and rejects or canonically re-encodes each mutation', () => {
  fc.assert(fc.property(valid, fc.nat(), fc.integer({ min: 1, max: 255 }), ({ from, value }, index, mask) => {
    const wire = encode(from, value, 7);
    if (!wire || JSON.stringify(decode(from, wire, 7)) !== JSON.stringify(value)) return false;
    const at = index % wire.length;
    wire[at] = (wire[at] ?? 0) ^ mask;
    const decoded = decode(from, wire, 7);
    if (decoded === null) return true;
    const copy = encode(from, decoded, 7);
    return copy?.length === wire.length && copy.every((byte, i) => byte === wire[i]);
  }), { seed: 713, numRuns: 500 });
});

it('rejects detached storage and throwing accessors without throwing', () => {
  const detached = new Uint8Array(2);
  structuredClone(detached, { transfer: [detached.buffer] });
  expect(decode('pc', detached, 7)).toBeNull();
  expect(encode('pc', { get id() { throw new Error(); } }, 7)).toBeNull();
  const view = new Uint8Array([9, 2, 33, 1, 9]).subarray(1, 4);
  expect(decode('phone', view, 7)).toEqual({ id: 33, answer: 1 });
});

it('fails closed on arbitrary input and rejects noncanonical objects', () => {
  fc.assert(fc.property(fc.anything(), fc.uint8Array(), (input, data) => {
    decode('phone', input, 7);
    decode('pc', data, 7);
    encode('pc', input, 7);
  }), { seed: 931 });
  const keep = { id: 1, probe: 0, tickSeq: 0 };
  for (const bad of [{ id: 33, answer: 0 }, { id: 33, answer: 1, extra: 0 },
    { ...keep, challenge: [0, -1] }, { ...keep, challenge: [0] }]) {
    expect(encode('phone', bad, 7)).toBeNull();
  }
});
