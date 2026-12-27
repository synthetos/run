import { deepStrictEqual } from 'node:assert/strict';
import { outcome } from '../../../test-fixtures/a16f520d/outcome.ts';
import * as baseline from '../../../test-fixtures/a16f520d/ihex.ts';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { parseIntelHex } from '../src/targets/xboot-xmega/ihex.ts';
import { X192A3 } from '../src/targets/xboot-xmega/part.ts';

const eof = ':00000001FF';
const reset = ':020000000C945E';

function record(type: number, offset: number, data: readonly number[]) {
  const bytes = [data.length, offset >> 8, offset & 255, type, ...data];
  bytes.push(-bytes.reduce((a, b) => a + b, 0) & 255);
  return ':' + Buffer.from(bytes).toString('hex');
}

const bytes = fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 32 });
const block = fc.constantFrom(':020000021000EC', ':020000040001F9', ':020000040002F8');
const valid = fc.tuple(block, fc.integer({ min: 0, max: 0xffe0 }), bytes, fc.constantFrom('\n', '\r\n'))
  .map(([base, offset, data, eol]) => [reset, base, record(0, offset, data), eof, '', ''].join(eol));

const boundary = fc.tuple(
  fc.constantFrom(0, 1, 2, 3, 4, 65535),
  fc.constantFrom(0, 1, 511, 512, 0x1fff, 0x2000, 0xfffa, 0xffff),
  fc.oneof(bytes, fc.constant([0x58, 0x42, 0x49, 0x46])),
  fc.boolean(),
).map(([high, offset, data, twice]) => {
  const line = record(0, offset, data);
  return [reset, record(4, 0, [high >> 8, high & 255]), line, ...(twice ? [line] : []), eof].join('\n');
});

const malformed = fc.tuple(
  fc.integer({ min: 0, max: 8 }), fc.integer({ min: 0, max: 1 }), bytes,
  fc.constantFrom('checksum', 'length', 'odd', 'after', 'unchanged', 'missing'),
).map(([type, offset, data, fault]) => {
  const line = record(type, offset, data);
  const variants = {
    checksum: line.slice(0, -2) + (line.endsWith('00') ? '01' : '00'),
    length: ':ff' + line.slice(3), odd: line.slice(0, -1), after: eof + '\n' + line, unchanged: line,
  };
  return fault === 'missing' ? line : [reset, variants[fault], eof].join('\n');
});

const edgeFiles = fc.constantFrom(
  '', 'x'.repeat(2 * 1024 * 1024 + 1), reset.slice(1), reset + '\r' + eof,
  [reset, '', eof], [reset, ':00000001', eof], [reset, ':00000101FE'], [eof],
  [record(0, 2, [1]), eof], [reset, record(0, 0xfff0, Array<number>(16).fill(1)), eof],
  [reset, record(4, 0, [0, 2]), record(0, 0xfffa, [0x58, 0x42, 0x49, 0x47]), eof],
  [reset, record(3, 1, [0, 0, 0, 0]), eof],
).map(file => typeof file === 'string' ? file : file.join('\n'));

it.each([
  ['edge files', edgeFiles],
  ['valid records', valid],
  ['address boundaries', boundary],
  ['record faults', malformed],
] as const)('matches the pre-split Intel HEX parser for %s', (_, corpus) => {
  expect(baseline.parseIntelHex).not.toBe(parseIntelHex);
  fc.assert(fc.property(corpus, input => {
    const before = outcome(() => baseline.parseIntelHex(input, X192A3));
    deepStrictEqual(outcome(() => parseIntelHex(input, X192A3)), before);
  }), { seed: 0x16f520d, numRuns: 128 });
});
