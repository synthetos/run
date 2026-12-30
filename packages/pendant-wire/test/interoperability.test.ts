import { expect, it } from 'vitest';
import { decode, encode } from '../src/index.ts';
import { cases, pinned } from './corpus.ts';
import { readFileSync } from 'node:fs';

it('exports every independent case for the mandatory app check', () => {
  const file = new URL('./fixtures/pinned.json', import.meta.url);
  const rows = Array.from(pinned());
  expect(rows.length).toBeGreaterThanOrEqual(57);
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(rows);
});

it('checks independent malformed records and exact boundaries', () => {
  for (const { from, hex, value } of pinned()) {
    const bytes = Buffer.from(hex, 'hex');
    expect(decode(from, bytes, 7)).toEqual(value);
    if (value) expect(encode(from, value, 7)).toEqual(Uint8Array.from(bytes));
  }
});

it('replays the same random corpus by seed with valid and rejected inputs', () => {
  const run = (seed: number) => Array.from(cases(seed, 100));
  const first = run(1);
  expect(first).toEqual(run(1));
  expect(first).not.toEqual(run(2));
  expect(first.some(c => c.value === null)).toBe(true);
  expect(first.some(c => c.value !== null)).toBe(true);
});
