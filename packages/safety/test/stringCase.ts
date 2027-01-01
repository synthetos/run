/** One quoted string of the safety documents, and the strings.ts function that must render it (strings.test.ts). */
import type * as S from '../src/strings.ts';

export type Doc = 'S' | 'OLD-S';
export type Sub = readonly [token: string, value: string];

export interface Case<E> {
  /** Which document holds the text, and the W/C id of its entry there. */
  readonly doc: Doc;
  readonly id: string;
  /** Index of the quoted string within that entry. */
  readonly segment: number;
  /** The strings.ts export(s) this case exercises. */
  readonly exports: readonly (keyof typeof S)[];
  readonly examples: readonly [E, E];
  readonly render: (example: E) => string;
  /** Placeholder → value, applied in order. */
  readonly subs: (example: E) => readonly Sub[];
}

/** A bare placeholder word, such as `N` or `T`, not part of a longer word. */
export function bareWord(token: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${token}(?![\\p{L}\\p{N}_])`, 'gu');
}
