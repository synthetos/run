import { expect, it } from 'vitest';
import { BEHAVIOURS } from '../src/honesty/behaviours.ts';

it.each([
  { model: 'tinyg-en', first: 'EN-CONNECT-S-PRECHECK', last: 'EN-PROBE-STAT', entries: 66, citations: 172 },
  { model: 'tinyg-440', first: 'TG-RX-RING', last: 'TG-SPINDLE-NOT-INHIBITED', entries: 35, citations: 90 },
])('retains the $model register boundaries and source references', ({ model, first, last, entries, citations }) => {
  const rows = BEHAVIOURS.filter(b => b.model === model);
  expect(rows).toHaveLength(entries);
  expect(rows[0]?.id).toBe(first);
  expect(rows.at(-1)?.id).toBe(last);
  expect(rows.flatMap(b => b.cites)).toHaveLength(citations);
});
