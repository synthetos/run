/** The jog and spindle speed fields as a person types in them (bench walk, item 12: a click and "3000" gave 1003000). */
import { expect, it, vi } from 'vitest';
import type { Hooks } from '../src/workspace/views/run/motionHooks.tsx';
import { speedField } from '../src/workspace/views/run/speedField.ts';
import { root, text } from './tree.ts';

const LIMITS = { min: 10, max: 5000, default: 1000 };
const MESSAGE = 'Jog speed must be 10 to 5000 mm/min.';

/** One field over plain slots: each call to `now` is a new render. */
function setup(limits: () => typeof LIMITS = () => LIMITS) {
  const slots: unknown[] = [];
  let next = 0;
  const slot = <T,>(make: () => T): number => {
    const i = next++;
    if (!(i in slots)) slots[i] = make();
    return i;
  };
  const hooks: Hooks = {
    state: <T,>(initial: T) => { const i = slot(() => initial); return [slots[i] as T, (v: T) => { slots[i] = v; }]; },
    memo: make => slots[slot(make)] as ReturnType<typeof make>,
    effect: () => undefined,
  };
  const doc: { activeElement: unknown } = { activeElement: null };
  const element = { value: '', ownerDocument: doc, select: vi.fn() };
  const now = () => { next = 0; return speedField(hooks, limits(), MESSAGE, 'jog-feed-error'); };
  const fire = (name: string, extra: object = {}) =>
    (now().input(true) as unknown as Record<string, (e: unknown) => void>)[name]?.({ currentTarget: element, ...extra });
  return {
    now, element, fire,
    type: (value: string) => { element.value = value; fire('onInput'); },
    click: () => { fire('onMouseDown'); doc.activeElement = element; fire('onClick'); },
  };
}

it('selects the old value on the click that enters the field, and leaves a second click its caret', () => {
  const field = setup();
  field.click();
  expect(field.element.select).toHaveBeenCalledTimes(1);
  field.click();
  expect(field.element.select).toHaveBeenCalledTimes(1);
});

it('marks a value above the limit while it is typed, with the limit in words', () => {
  const field = setup();
  field.type('1003000');
  const now = field.now();
  expect(now.valid).toBe(false);
  expect(now.input(true)).toMatchObject({ 'aria-invalid': true, 'aria-describedby': 'jog-feed-error' });
  expect(text(root(now.error))).toBe(MESSAGE);
  field.type('3000');
  expect(field.now()).toMatchObject({ valid: true, value: 3000, error: null });
});

it('waits with a value that can still become right until the field is left', () => {
  const field = setup();
  for (const draft of ['', '3']) {
    field.type(draft);
    expect(field.now()).toMatchObject({ valid: false, error: null });
  }
  field.fire('onBlur');
  expect(text(root(field.now().error))).toBe(MESSAGE);
});

it('shows a new default until something is typed, then keeps what was typed', () => {
  let limits = LIMITS;
  const field = setup(() => limits);
  expect(field.now().value).toBe(1000);
  limits = { ...LIMITS, default: 2000 };
  expect(field.now()).toMatchObject({ value: 2000, valid: true });
  expect(field.now().input(true)).toMatchObject({ value: '2000' });
  field.type('1500');
  limits = { ...LIMITS, default: 3000 };
  expect(field.now().value).toBe(1500);
});
