import { readNumber, stepNumber } from './readNumber.ts';

/** A draft belongs to one field. Key the component by record when switching jobs. */
export interface DecimalOptions {
  readonly value: number;
  readonly save: (value: number) => void;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly positive?: boolean;
  readonly disabled?: boolean;
}

function numberInRange(text: string, options: DecimalOptions): number | null {
  const n = readNumber(text);
  if (n === null || (options.positive && n <= 0)) return null;
  return n >= (options.min ?? -Infinity) && n <= (options.max ?? Infinity) ? n : null;
}

/** Like speedField, retain the literal input and only show errors on commit.
 * The timer tracks edits, never renders. Step is an arrow increment, not a rounding rule. */
export function decimalDraft(redraw: () => void) {
  let draft: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let invalid = false;
  let latest: DecimalOptions;

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    draft = null;
    invalid = false;
  }

  function commit() {
    if (timer === undefined || draft === null) return;
    clearTimeout(timer);
    timer = undefined;
    const value = numberInRange(draft, latest);
    invalid = value === null;
    if (value !== null && value !== latest.value) latest.save(value);
    redraw();
  }

  function edit(raw: string) {
    if (latest.disabled) return;
    clearTimeout(timer);
    draft = raw;
    invalid = false;
    timer = setTimeout(commit, 600);
    redraw();
  }

  function nudge(direction: 1 | -1) {
    const current = numberInRange(draft ?? String(latest.value), latest);
    const step = latest.step;
    if (current === null || step === undefined || step <= 0) return;
    const next = stepNumber(current, step, direction);
    if (numberInRange(String(next), latest) !== null) edit(String(next));
  }

  function blur() {
    commit();
    if (!invalid) draft = null;
    redraw();
  }

  function bind(options: DecimalOptions) {
    latest = options;
    if (options.disabled) cancel();
    return { text: draft ?? String(options.value), invalid, edit, commit, blur, nudge };
  }

  return { bind, cancel };
}
