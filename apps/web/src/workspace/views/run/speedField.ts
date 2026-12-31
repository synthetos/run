import { h } from 'preact';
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
  const value = Number(text);
  const valid = Number.isInteger(value) && value >= limits.min && value <= limits.max;
  // More digits cannot bring a value back below the limit: say so at once. A short draft may still grow.
  const show = !valid && (committed || value > limits.max);
  const entry = hk.memo(() => ({ click: false }), []);
  const field = {
    type: 'number', min: limits.min, max: limits.max, step: 1, value: text,
    'aria-invalid': show, 'aria-describedby': show ? id : undefined,
  };
  const input = (enabled: boolean) => !enabled ? { ...field, disabled: true } : {
    ...field,
    // The click that enters the field selects the old value, so typing replaces it. The next one places the caret.
    onMouseDown: ({ currentTarget: input }: MouseEvent) => { entry.click = (input as HTMLInputElement).ownerDocument.activeElement !== input; },
    onClick: (e: MouseEvent) => {
      if (entry.click) (e.currentTarget as HTMLInputElement).select();
      entry.click = false;
    },
    onInput: (e: Event) => { setText((e.currentTarget as HTMLInputElement).value); setCommitted(false); },
    onBlur: () => setCommitted(true),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter') setCommitted(true);
      // Preserve the jog keyboard increment without imposing it on typed values.
      if (limits.arrowStep && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const next = value + (e.key === 'ArrowUp' ? limits.arrowStep : -limits.arrowStep);
        if (valid && next >= limits.min && next <= limits.max) setText(String(next));
      }
    },
  };
  const error = show ? h('p', { id, class: 'field-error', role: 'alert' }, message) : null;
  return { value, valid, input, error, reason: valid ? null : message };
}

export type SpeedField = ReturnType<typeof speedField>;
