/** First unused positive T number, including gaps in an unsorted table. */
export function freeToolNumber(list: readonly { readonly number: number }[]): number {
  const used = new Set(list.map(t => t.number));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

const FIRST_SPARE = 7;

/**
 * The number for a tool that cannot keep its own: the first free one from T7 up, then T1 to T6. The samples held T1
 * to T6 until 2026-12-31, so a tool that had to move before then still shows the number it had. 1000: none is free.
 */
export function spareToolNumber(taken: (n: number) => boolean): number {
  for (let n = FIRST_SPARE; n <= 999; n++) if (!taken(n)) return n;
  for (let n = 1; n < FIRST_SPARE; n++) if (!taken(n)) return n;
  return 1000;
}
