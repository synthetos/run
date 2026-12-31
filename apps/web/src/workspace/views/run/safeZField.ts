import { h, type ComponentChild } from 'preact';
import { numberInput } from '../numberField.ts';

interface SafeZ {
  readonly safe: number;
  readonly enabled: boolean;
  readonly setSafeZ: (height: number) => void;
}

/** Saving on every key made "-" a 0 and "-5" a 5, which sends Z up instead of leaving it. */
export function safeZField({ safe, enabled, setSafeZ }: SafeZ): ComponentChild {
  // An unchanged height is not saved: Run's own suggestion stays a suggestion.
  const { onChange, onKeyDown, ...props } = numberInput({ value: safe, save: (height) => { if (height !== safe) setSafeZ(height); } });
  return h('input', {
    ...props,
    ...(enabled ? { onChange, onKeyDown } : { disabled: true }),
    'aria-label': 'Safe Z height in machine coordinates, mm',
    'data-machine-control': 'zero',
    title: 'Machine Z that Go rises to before X and Y move; never lower than Z is now.',
  });
}
