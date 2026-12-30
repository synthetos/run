/** A labelled number input with a unit, as the Setup and Place panels use it. It only reports finite values at or above `min`. */
import { h, type ComponentChild } from 'preact';

/** Native number editing owns the text until change, including a partial minus sign
 * or decimal. A status render must not assign the old model value over that draft.
 * Reflect changes from outside this field (for example a new fixture) when idle. */
export function numberDraft(value: number) {
  return {
    defaultValue: value,
    ref(input: HTMLInputElement | null) {
      if (input && input.ownerDocument.activeElement !== input && input.value !== String(value)) input.value = String(value);
    },
  };
}

export function field(label: string, value: number, onChange: (n: number) => void, {
  unit = 'mm', step = 0.5, min = 0, max,
}: { readonly unit?: string; readonly step?: number; readonly min?: number; readonly max?: number } = {}): ComponentChild {
  return h(
    'label',
    { class: 'field', key: label },
    h('span', null, label),
    h(
      'span',
      { class: 'unit-input' },
      h('input', {
        type: 'number',
        ...numberDraft(value),
        step,
        min,
        max,
        onChange: (e: Event) => {
          const input = e.currentTarget as HTMLInputElement;
          const n = Number.parseFloat(input.value);
          if (Number.isFinite(n) && n >= min && (max === undefined || n <= max)) onChange(n);
          else input.value = String(value);
        },
      }),
      h('i', null, unit),
    ),
  );
}
