/**
 * The one way a typed or pasted length is read. The whole text must be a number, with "-" or the long minus Run
 * shows. Dropping what cannot be read would turn "−5" into 5 and "2,5" into 25, so those give null instead.
 */
export function readNumber(text: string): number | null {
  const plain = text.trim().replace(/^−/, '-');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(plain)) return null;
  // Adding 0 makes -0 a plain 0. Hundreds of digits read as Infinity: no length.
  const n = Number(plain) + 0;
  return Number.isFinite(n) ? n : null;
}

/** The on-screen keyboard for a number. An iPhone's decimal keys have no minus. */
export const keypad = (min = -Infinity): 'text' | 'decimal' => (min < 0 ? 'text' : 'decimal');

/** Which way an arrow key steps the number, or null. With another key held it moves or selects text as usual. */
export function arrowStep(e: KeyboardEvent): 1 | -1 | null {
  if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return null;
  return e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : null;
}

/** One arrow key press.Both operands are scaled, so 0.1 + 0.05 gets no floating-point tail. */
export function stepNumber(value: number, step: number, direction: 1 | -1): number {
  const places = (n: number): number => String(n).split('.')[1]?.length ?? 0;
  const scale = 10 ** Math.max(places(value), places(step));
  return (Math.round(value * scale) + direction * Math.round(step * scale)) / scale + 0;
}
