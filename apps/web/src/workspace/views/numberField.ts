/** The number inputs of the Setup, Place, Offsets and Machines panels. They save whole numbers in range, or nothing. */
import { h, type ComponentChild } from 'preact';
import { readNumber, stepNumber } from './fields/readNumber.ts';

/** The input owns the text until change, including a partial minus sign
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

interface NumberInput {
  readonly value: number;
  readonly save: (value: number) => void;
  /** Told what was refused: the number out of range, or null when the text is not a number. */
  readonly refused?: (value: number | null) => void;
  readonly step?: number | undefined;
  readonly min?: number;
  readonly max?: number | undefined;
}

/**
 * Props of a text input for one number. It is saved on leaving the field or Enter, and by the arrow keys. It is a
 * text input because a browser's number input hides what it dropped: a pasted "−5" arrives there as 5.
 */
export function numberInput({ value, save, refused, step = 1, min = -Infinity, max = Infinity }: NumberInput) {
  const put = (input: HTMLInputElement, n: number): void => {
    input.value = String(n);
    save(n);
  };
  return {
    type: 'text',
    inputmode: 'decimal',
    ...numberDraft(value),
    step,
    min: Number.isFinite(min) ? min : undefined,
    max: Number.isFinite(max) ? max : undefined,
    onChange: (e: Event) => {
      const input = e.currentTarget as HTMLInputElement;
      const n = readNumber(input.value);
      if (n !== null && n >= min && n <= max) return put(input, n);
      input.value = String(value);
      refused?.(n);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const input = e.currentTarget as HTMLInputElement;
      const now = readNumber(input.value);
      const next = now === null ? null : stepNumber(now, step, e.key === 'ArrowUp' ? 1 : -1);
      if (next !== null && next >= min && next <= max) put(input, next);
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
      h('input', numberInput({ value, save: onChange, step, min, max })),
      h('i', null, unit),
    ),
  );
}
