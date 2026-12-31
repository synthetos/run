import { h, type ComponentChild } from 'preact';
import { numberInput } from '../numberField.ts';

interface SafeZ {
  readonly safe: number;
  readonly enabled: boolean;
  readonly setSafeZ: (height: number) => void;
}

/** Saving on every key made "-" a 0 and "-5" a 5, which sends Z up instead of leaving it. */
export function safeZField({ safe, enabled, setSafeZ }: SafeZ): ComponentChild {
  // numberInput does not save an unchanged height: Run's own suggestion stays a suggestion.
  const { onChange, onInput, onBlur, onKeyDown, ...props } = numberInput({ value: safe, save: setSafeZ });
  return h('input', {
    ...props,
    // A disabled machine control carries no handler at all.
    ...(enabled ? { onChange, onInput, onBlur, onKeyDown } : { disabled: true }),
    'aria-label': 'Safe Z height in machine coordinates, mm',
    'data-machine-control': 'zero',
    title: 'Machine Z that Go rises to before X and Y move; never lower than Z is now.',
  });
}
