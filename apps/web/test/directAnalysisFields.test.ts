import { DialFields } from '../src/workspace/views/analyze/DialFields.tsx';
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

it('uses six positions and stores an edited speed on change without Enter', () => {
  const onChange = vi.fn();
  const tree = root(DialFields({ fields: { minRpm: '10000', maxRpm: '20000' }, onChange }));
  const count = one(tree, byAttr('data-advisor-field', 'dial'));
  expect(count.props['value']).toBe(6);
  enter(one(tree, byAttr('data-dial', '3')), '14300');
  expect(onChange).toHaveBeenCalledWith('dial', '1=10000,2=12000,3=14300,4=16000,5=18000,6=20000');
  enter(count, '3');
  expect(onChange).toHaveBeenLastCalledWith('dial', '1=10000,2=15000,3=20000');
});

it('commits a one-line answer on blur without Enter', () => {
  const onChange = vi.fn();
  const question = { scope: 'machine', key: 'minRpm', label: 'Speed' } as const;
  const tree = root(QuestionField({ question, value: '', onChange }));
  const input = one(tree, byAttr('data-advisor-field', 'minRpm'));
  expect(one(tree, el => el.tag === 'label').props['for']).toBe(input.props['id']);
  enter(input, '10000', 'onBlur');
  expect(onChange).toHaveBeenCalledWith('minRpm', '10000');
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

it('keeps dial letters and edited speeds when adding or removing positions', () => {
  const onChange = vi.fn();
  const fields = { minRpm: '10000', maxRpm: '20000', dial: 'A=10100,B=14400,C=19800' };
  const tree = root(DialFields({ fields, onChange }));
  const count = one(tree, byAttr('data-advisor-field', 'dial'));
  enter(count, '4');
  expect(onChange).toHaveBeenLastCalledWith('dial', 'A=10100,B=14400,C=19800,4=20000');
  enter(count, '2');
  expect(onChange).toHaveBeenLastCalledWith('dial', 'A=10100,B=14400');
});

it('does not generate invalid speeds when a range endpoint is missing', () => {
  const onChange = vi.fn();
  const tree = root(DialFields({ fields: { minRpm: 'invalid', maxRpm: '20000', dial: '1=12000,2=18500' }, onChange }));
  enter(one(tree, byAttr('data-advisor-field', 'dial')), '4');
  expect(onChange).not.toHaveBeenCalled();
});
