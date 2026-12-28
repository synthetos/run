import { expect, it, vi } from 'vitest';
import { field } from '../src/workspace/views/numberField.ts';
import { one, root } from './tree.ts';

it('applies the default minimum and a custom signed minimum inclusively', () => {
  const change = vi.fn();
  const inputs = [field('Stock', 1, change), field('Offset', 0, change, { step: 1, min: -10 })];
  for (const input of inputs) {
    const el = one(root(input), item => item.tag === 'input');
    for (const value of ['-11', '-10', '0', 'Infinity', '']) {
      (el.props.onChange as (event: unknown) => void)({ currentTarget: { value } });
    }
  }
  expect(change.mock.calls).toEqual([[0], [-10], [0]]);
});
