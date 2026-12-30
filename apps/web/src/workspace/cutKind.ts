/** The kind of cut an operation's own name states ("Clear the centre pocket"), or null. The user can always change it. Pure. */
import type { OperationKind } from '@synthetos/advisor';

const WORDS: readonly (readonly [OperationKind, RegExp])[] = [
  ['finish', /\bfinish(?:ing)?(?![a-z])/i],
  ['adaptive', /\badaptive(?![a-z])/i],
  ['drill', /\b(?:drill(?:ing)?|bor(?:e|ing))(?![a-z])/i],
  ['v-carve', /\bv-?\s?carv(?:e|ing)(?![a-z])/i],
  ['slot', /\bslot(?:ting)?(?![a-z])/i],
  ['pocket', /\bpocket(?:ing)?(?![a-z])/i],
  ['profile', /\b(?:profile|contour|cut\s?-?out|outline|outside)(?![a-z])/i],
];

export function cutKind(name: string): OperationKind | null {
  const found = WORDS.filter(([, word]) => word.test(name)).map(([kind]) => kind);
  // "Finish profile" and "Adaptive pocket" say how the shape is cut. Any other pair is a guess.
  const how = found[0];
  return found.length === 1 || how === 'finish' || how === 'adaptive' ? how ?? null : null;
}
