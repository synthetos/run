import { expect, it, vi } from 'vitest';
import { field, numberDraft } from '../src/workspace/views/numberField.ts';
import { one, root } from './tree.ts';

it('applies the default minimum and a custom signed minimum inclusively', () => {
  const change = vi.fn();
  const inputs = [field('Stock', 1, change), field('Offset', 5, change, { step: 1, min: -10 })];
  for (const input of inputs) {
    const el = one(root(input), item => item.tag === 'input');
    for (const value of ['-11', '-10', '0', 'Infinity', '']) {
      (el.props.onChange as (event: unknown) => void)({ currentTarget: { value } });
    }
  }
  expect(change.mock.calls).toEqual([[0], [-10], [0]]);
});

it('preserves a focused numeric draft while reflecting external edits after blur', () => {
  const fieldNode = one(root(field('Corner X', 180, vi.fn())), item => item.tag === 'input');
  expect(fieldNode.props.value).toBeUndefined();
  expect(fieldNode.props.defaultValue).toBe('180');
  const doc: { activeElement: unknown } = { activeElement: null };
  const input = { value: '1', ownerDocument: doc } as unknown as HTMLInputElement;
  doc.activeElement = input;
  numberDraft(180).ref(input);
  expect(input.value).toBe('1');
  doc.activeElement = null;
  numberDraft(132).ref(input);
  expect(input.value).toBe('132');
});
