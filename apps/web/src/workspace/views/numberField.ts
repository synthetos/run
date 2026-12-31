/** The number input of every panel that saves on leaving the field. It saves the whole number in range, or nothing. */
import { h, type ComponentChild } from 'preact';
import { readNumber, stepNumber } from './fields/readNumber.ts';

/** The input owns the text until change, including a partial minus sign
 * or decimal. A status render must not assign the old model value over that draft.
 * Reflect changes from outside this field (for example a new fixture) when idle. */
export function numberDraft(value: number | undefined) {
  const text = shown(value);
  return {
    defaultValue: value ?? '',
    ref(input: HTMLInputElement | null) {
      if (input && input.ownerDocument.activeElement !== input && input.value !== text) input.value = text;
    },
  };
}

const shown = (value: number | undefined): string => (value === undefined ? '' : String(value));

interface NumberInput {
  readonly value: number | undefined;
  /** May answer with the number that stands instead, which the field then shows. */
  readonly save: (value: number) => number | void;
  /** The field was cleared. Answers with what stands then. Without it an empty field is refused. */
  readonly empty?: () => number | undefined;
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
export function numberInput({ value, save, empty, refused, step = 1, min = -Infinity, max = Infinity }: NumberInput) {
  const put = (input: HTMLInputElement, n: number): void => {
    input.value = String(n);
    const stands = save(n);
    if (typeof stands === 'number') input.value = String(stands);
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
      if (empty !== undefined && input.value.trim() === '') {
        input.value = shown(empty());
        return;
      }
      const n = readNumber(input.value);
      if (n !== null && n >= min && n <= max) return put(input, n);
      input.value = shown(value);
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
