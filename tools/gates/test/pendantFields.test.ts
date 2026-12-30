import { expect, it } from 'vitest';
import { validate } from '../src/pendant/validate.ts';

const length = { name: 'length', type: 'u16', unit: 'bytes', offset: 2, min: 1, max: 64, enum: null, reserved: 0, example: 2 };
const tail = { ...length, name: 'name', type: 'tail', unit: 'utf8', offset: 4, example: 'é' };
const blob = { ...length, name: 'nonce', type: 'bytes32', min: 32, max: 32, example: Array.from({ length: 32 }, (_, i) => i) };

function check(fields: unknown[], size = 4) {
  return validate({ version: 2, enums: {}, records: [{
    version: 2, id: 1, name: 'Example', from: 'pc', class: 'session', stream: 'session', length: size, fields,
  }] });
}

it('accepts exact nonces and bounded text or binary tails with byte counts', () => {
  expect(check([blob], 34).records).toHaveLength(1);
  expect(check([length, tail]).records).toHaveLength(1);
  expect(check([length, { ...tail, unit: 'bytes', example: [0, 255] }]).records).toHaveLength(1);
});

it('rejects malformed blobs, unbounded tails and ambiguous lengths', () => {
  for (const patch of [{ min: 31 }, { max: 33 }, { example: [] }, { example: [...blob.example.slice(1), 256] }]) {
    expect(() => check([{ ...blob, ...patch }], 34)).toThrow();
  }
  for (const patch of [{ example: 'A' }, { example: '\u0000a' }, { example: '\ud800' }, { unit: 'hex' },
    { offset: 5 }, { min: 0 }, { max: 65 }, { reserved: 1 }, { enum: 'x' }]) {
    expect(() => check([length, { ...tail, ...patch }])).toThrow();
  }
  expect(() => check([{ ...tail, offset: 2 }])).toThrow();
  expect(() => check([{ ...length, max: 1990 }, { ...tail, max: 1990 }])).toThrow();
  expect(() => check([length, tail, { ...length, offset: 4, name: 'more' }], 6)).toThrow();
});

it('accepts only printable ASCII and line separators for SDP tails', () => {
  const sdp = (example: string) => check([length, { ...tail, unit: 'ascii-sdp', example }]);
  expect(sdp('\r\n').records).toHaveLength(1);
  for (const text of ['é', 'a\t', '\x7fx', 'x\0']) expect(() => sdp(text)).toThrow();
  expect(() => check([{ ...length, unit: 'ascii-sdp' }])).toThrow();
});

it('restricts command and stop senders, with explicit PC reply exceptions', () => {
  const schema = check([length, tail]);
  const row = (name: string, from: string, kind: string, id: number) =>
    validate({ ...schema, records: [{ ...schema.records[0], name, from, class: kind, id }] });
  for (const [kind, reply, id] of [['command', 'CmdResult', 67], ['stop', 'StopAck', 66]] as const) {
    expect(row(reply, 'pc', kind, id)).toBeDefined();
    expect(row('Request', 'phone', kind, 5)).toBeDefined();
    expect(() => row(reply, 'phone', kind, id)).toThrow();
    expect(() => row('Request', 'pc', kind, 5)).toThrow();
    expect(() => row(reply, 'pc', 'state', id)).toThrow();
    expect(() => row('Alias', 'phone', kind, id)).toThrow();
    expect(() => row(reply, 'pc', kind, 88)).toThrow();
  }
  expect(row('Chunk', 'pc', 'bulk', 99)).toBeDefined();
});
