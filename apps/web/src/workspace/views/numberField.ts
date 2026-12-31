/** The number input of every panel that saves on leaving the field. It saves the whole number in range, or nothing. */
import { h, type ComponentChild } from 'preact';
import { arrowStep, keypad, readNumber, stepNumber } from './fields/readNumber.ts';

/** The input owns the text until change, including a partial minus sign
 * or decimal. A status render must not assign the old model value over that draft.
 * Reflect changes from outside this field (for example a new fixture) when idle. */
export function numberDraft(value: number | undefined) {
  const text = shown(value);
  return {
    defaultValue: text,
    ref(input: HTMLInputElement | null) {
      if (input && input.ownerDocument.activeElement !== input && input.value !== text) input.value = text;
    },
  };
}

const shown = (value: number | undefined): string => (value === undefined ? '' : String(value));

interface NumberInput {
  readonly value: number | undefined;
  /** False refuses the edit. A number replaces the proposed value. */
  readonly save: (value: number) => number | boolean | void;
  /** The field was cleared. Answers with what stands then. Without it an empty field is refused. */
  readonly empty?: () => number | undefined;
  /** Told what was refused: the number out of range, or null when the text is not a number. */
  readonly refused?: (value: number | null) => void;
  /** Told on leaving that the stored number was entered again: nothing to save, but an earlier refusal is over. */
  readonly unchanged?: () => void;
  /** Told while editing, for a panel that judges the number at once: the number in range, or null. Null again on leaving. */
  readonly typed?: (value: number | null) => void;
  readonly step?: number | undefined;
  readonly min?: number;
  readonly max?: number | undefined;
}

/** Inputs with arrow key steps not saved yet: the browser sends no change event for text a script has set. */
const stepped = new WeakSet<HTMLInputElement>();
/** Inputs edited since the last refusal. The browser sends no change event when the stored number is typed again. */
const edited = new WeakSet<HTMLInputElement>();

/**
 * Props of a text input for one number. Typing and arrow keys are saved on leaving the field or Enter. It is a
 * text input because a browser's number input hides what it dropped: a pasted "−5" arrives there as 5.
 */
export function numberInput({ value, save, empty, refused, unchanged, typed, step = 1, min = -Infinity, max = Infinity }: NumberInput) {
  const edit = (input: HTMLInputElement): void => {
    edited.add(input);
    const n = readNumber(input.value);
    typed?.(n === null || n < min || n > max ? null : n);
  };
  const take = (input: HTMLInputElement): void => {
    stepped.delete(input);
    if (empty !== undefined && input.value.trim() === '') {
      input.value = shown(empty());
      return;
    }
    const n = readNumber(input.value);
    if (n === null || n < min || n > max) {
      input.value = shown(value);
      edited.delete(input);
      refused?.(n);
      return;
    }
    // After an arrow key and Enter the browser reports the same number once more.
    const stands = n === value ? n : save(n);
    input.value = shown(stands === false ? value : typeof stands === 'number' ? stands : n);
  };
  const saveSteps = (input: HTMLInputElement): void => {
    if (stepped.has(input)) take(input);
  };
  const leave = (input: HTMLInputElement): void => {
    saveSteps(input);
    if (edited.delete(input) && readNumber(input.value) === value) unchanged?.();
    typed?.(null);
  };
  return {
    type: 'text',
    inputmode: keypad(min),
    ...numberDraft(value),
    step,
    min: Number.isFinite(min) ? min : undefined,
    max: Number.isFinite(max) ? max : undefined,
    onChange: (e: Event) => take(e.currentTarget as HTMLInputElement),
    onInput: (e: Event) => edit(e.currentTarget as HTMLInputElement),
    onBlur: (e: FocusEvent) => leave(e.currentTarget as HTMLInputElement),
    onKeyDown: (e: KeyboardEvent) => {
      const input = e.currentTarget as HTMLInputElement;
      if (e.key === 'Enter') return saveSteps(input);
      const way = arrowStep(e);
      if (way === null) return;
      e.preventDefault();
      const now = readNumber(input.value);
      const next = now === null ? null : stepNumber(now, step, way);
      if (next === null || next < min || next > max) return;
      input.value = String(next);
      stepped.add(input);
      edit(input);
    },
  };
}

export function field(label: string, value: number, onChange: (n: number) => boolean | void, {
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
