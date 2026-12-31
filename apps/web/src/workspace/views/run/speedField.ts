import { h } from 'preact';
import { readNumber, stepNumber } from '../fields/readNumber.ts';
import type { Hooks } from './motionHooks.tsx';

interface Limits {
  readonly min: number;
  readonly max: number;
  readonly default: number;
  readonly arrowStep?: number;
}

/** The wire format uses whole speeds. Never round, clamp or replace a draft while editing. */
export function speedField(hk: Hooks, limits: Limits, message: string, id: string) {
  const [text, setText] = hk.state(String(limits.default));
  const [committed, setCommitted] = hk.state(false);
  const value = readNumber(text) ?? NaN;
  const valid = Number.isInteger(value) && value >= limits.min && value <= limits.max;
  const show = committed && !valid;
  const field = {
    type: 'text', inputmode: 'numeric', value: text,
    'aria-invalid': show, 'aria-describedby': show ? id : undefined,
  };
  const input = (enabled: boolean) => !enabled ? { ...field, disabled: true } : {
    ...field,
    onInput: (e: Event) => { setText((e.currentTarget as HTMLInputElement).value); setCommitted(false); },
    onBlur: () => setCommitted(true),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') setCommitted(true);
      // The arrow keys' increment is never imposed on typed values.
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = stepNumber(value, limits.arrowStep ?? 1, e.key === 'ArrowUp' ? 1 : -1);
        if (valid && next >= limits.min && next <= limits.max) setText(String(next));
      }
    },
  };
  const error = show ? h('p', { id, class: 'field-error', role: 'alert' }, message) : null;
  return { value, valid, input, error, reason: valid ? null : message };
}

export type SpeedField = ReturnType<typeof speedField>;
