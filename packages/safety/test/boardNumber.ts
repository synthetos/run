/**
 * The number TinyG reads for a word, and the target it makes of it: float32 in the order of the source.
 *
 * `boardNumber` is avr-libc's strtod (the firmware's strtof, @cite EN tinyg.h:155): the digits as one 32-bit whole number,
 * turned into a float, then multiplied by 1e-32, 1e-16 ... 0.1 for the decimals written. Held against the library itself
 * in simavr (avr-gcc 9.5, 2027-01-01): 9 000 words with 0 to 8 decimals, all the same bit for bit.
 */
const f32 = Math.fround;
const POWERS = [32, 16, 8, 4, 2, 1] as const;

export function boardNumber(text: string): number {
  const [, sign, whole = '', decimals = ''] = /^([+-]?)(\d*)\.?(\d*)$/.exec(text) as RegExpExecArray;
  const digits = whole + decimals;
  if (digits.length > 9) throw new Error(`${text}: more digits than this model keeps`);
  let value = f32(Number(digits));
  let left = decimals.length;
  for (const power of POWERS) {
    if (left < power) continue;
    value = f32(value * f32(10 ** -power));
    left -= power;
  }
  return sign === '-' ? -value : value;
}

/** offset + millimetres(word), then + the tool offset (@cite EN cm_coords.c `cm_set_model_target`). */
export function boardTarget(text: string, { inch, offset, tool }: { inch: boolean; offset: number; tool: number }): number {
  const mm = boardMm(text, inch);
  return f32(f32(f32(offset) + mm) + f32(tool));
}

export function boardMm(text: string, inch: boolean): number {
  const value = boardNumber(text);
  return inch ? f32(value * f32(25.4)) : value;
}
