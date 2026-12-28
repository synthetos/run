import { expect, it } from 'vitest';
import { BEHAVIOURS } from '../src/honesty/behaviours.ts';
import { validateBehaviours } from '../src/honesty/status.ts';

it.each(['EN-RX-RING', 'TG-RX-RING'])('keeps register and citation errors in source order for %s', id => {
  const entry = BEHAVIOURS.find(b => b.id === id)!;
  const cite = entry.cites[0]!;
  expect(validateBehaviours([entry, {
    ...entry, summary: '', status: 'UNVERIFIED', bench: '',
    cites: [{ ...cite, file: '../invalid.c', lines: [5, 3], quote: '' }],
  }])).toEqual([
    `${id}: duplicate id`,
    `${id}: summary too short`,
    `${id}: UNVERIFIED needs the bench task that closes it`,
    `${id}: bad line range 5-3 in ../invalid.c`,
    `${id}: empty quote for ../invalid.c`,
    `${id}: bad path ../invalid.c`,
  ]);
});
