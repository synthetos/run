import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { QuestionField } from '../src/workspace/views/analyze/QuestionField.tsx';
import { analysisNotes } from '../src/workspace/views/analyze/analysisNotes.ts';
import type { Fix } from '../src/workspace/views/analyze/fix.ts';
import { field } from '../src/workspace/views/numberField.ts';
import { LengthField } from '../src/workspace/views/tools/LengthField.tsx';
import { byAttr, one, root, type El } from './tree.ts';

function enter(input: El, value: string, handler = 'onChange') {
  (input.props[handler] as (event: unknown) => void)({ currentTarget: { value } });
}

it('labels the dial as text and passes its exact answer back with the question key', () => {
  const onChange = vi.fn();
  const question = { scope: 'machine', key: 'dial', label: 'Dial setting' } as const;
  const tree = root(QuestionField({ question, value: '', onChange }));
  const input = one(tree, byAttr('data-advisor-field', 'dial'));
  expect(input.props['type']).toBe('text');
  expect(one(tree, el => el.tag === 'label').props['for']).toBe(input.props['id']);
  enter(input, 'B-3');
  expect(onChange).toHaveBeenCalledWith('dial', 'B-3');
});

it('accepts the configured lower limit and rejects smaller or nonfinite numbers', () => {
  const change = vi.fn();
  const input = one(root(field('X', 1, change, { step: 0.5, min: -2 })), el => el.tag === 'input');
  for (const value of ['-2.1', '', 'Infinity', '-2', '0.5']) enter(input, value);
  expect(change.mock.calls).toEqual([[-2], [0.5]]);
});

it('retains invalid inch edits and emits only valid lengths in millimetres', async ({ onTestFinished }) => {
  const host = { childNodes: [] } as unknown as HTMLElement;
  const onChange = vi.fn();
  const onValidity = vi.fn();
  let input: El;
  function Probe() {
    const node = LengthField({ field: 'shank', label: 'Shank', unit: 'in', value: 12.7, onChange, onValidity });
    input = one(root(node), el => el.tag === 'input');
    return null;
  }
  onTestFinished(() => act(() => { render(null, host); }));
  await act(() => { render(h(Probe, {}), host); });
  expect(input!.props['value']).toBe('0.5');
  await act(() => enter(input, '1/0', 'onInput'));
  expect(input!.props).toMatchObject({ value: '1/0', 'aria-invalid': 'true' });
  expect(onValidity).toHaveBeenLastCalledWith('shank', false);
  expect(onChange).not.toHaveBeenCalled();
  await act(() => enter(input, '1/4', 'onInput'));
  expect(onChange).toHaveBeenCalledWith(6.35);
  expect(onValidity).toHaveBeenLastCalledWith('shank', true);
});

it('links a localized finding to its file line and leaves whole-file advice unlinked', () => {
  const fix: Fix = { id: 'a', kind: 'slow', title: 'Feed', meaning: ['Why', 'More'], todo: ['Next'],
    details: [], fromSent: 1, toSent: 4, line: 17, lineSent: 2, linked: true, regions: [], weight: 3 };
  const notes = analysisNotes([fix, { ...fix, id: 'b', linked: false }]);
  expect(notes[0]).toMatchObject({ body: 'Why', detail: 'More Next', link: { kind: 'line', line: 17 } });
  expect(notes[1]).not.toHaveProperty('link');
});
