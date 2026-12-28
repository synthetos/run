import { h } from 'preact';
import { afterEach, expect, it, vi } from 'vitest';
import { CoolantQuestion } from '../src/wizard/CoolantQuestion.tsx';
import { PickCard } from '../src/wizard/PickCard.tsx';
import { trackMachineStrip } from '../src/wizard/safetyBarOffset.ts';
import { all, byAttr, one, root, text } from './tree.ts';

afterEach(() => {
  trackMachineStrip(null);
  vi.unstubAllGlobals();
});

it('explains where to save a machine when there is nowhere to record the wiring', () => {
  const view = root(CoolantQuestion({ coolant: null, onCoolant: null }));
  expect(text(view)).toContain('Save your machine in step 2');
  expect(all(view, byAttr('type', 'radio'))).toHaveLength(0);
});

it('checks just the saved choice and reports the value of each labelled radio', () => {
  const choose = vi.fn();
  const view = root(CoolantQuestion({ coolant: 'mist', onCoolant: choose }));
  const cards = all(view, el => el.tag === 'label');
  expect(cards.map(text)).toEqual(['Not used', 'Flood coolant', 'Mist', 'Air blast']);
  const inputs = cards.map(card => one(card, byAttr('type', 'radio')));
  expect(inputs.filter(el => el.props['checked']).map(el => el.props['value'])).toEqual(['mist']);
  expect(choose).not.toHaveBeenCalled();
  for (const input of inputs) (input.props['onChange'] as () => void)();
  expect(choose.mock.calls).toEqual([['none'], ['flood'], ['mist'], ['air']]);
});

it('keeps the pick description and optional field inside the same label', () => {
  const props = { name: 'project', value: 'custom', title: 'Custom', checked: false, onChange: vi.fn() };
  const compact = root(PickCard(props));
  expect(all(compact, byAttr('class', 'wizard-pick-text'))).toHaveLength(0);
  const card = root(PickCard({ ...props, text: 'Choose a name', children: h('input', { type: 'text' }) }));
  expect(card.tag).toBe('label');
  expect(text(card)).toBe('CustomChoose a name');
  expect(one(card, byAttr('type', 'radio')).props).toMatchObject({ name: 'project', value: 'custom', checked: false });
  expect(one(card, byAttr('type', 'text'))).toBeDefined();
});

it('follows the machine strip when it wraps and disconnects on replacement and unmount', () => {
  let bottom = 54.6;
  const bar = { querySelectorAll: () => [], getBoundingClientRect: () => ({ bottom }) };
  const setProperty = vi.fn(), observe = vi.fn(), disconnect = vi.fn();
  const frame = { style: { setProperty } } as unknown as HTMLElement;
  let resize = () => {};
  vi.stubGlobal('document', { querySelector: (selector: string) => selector === '[data-region="machine-strip"]' ? bar : null });
  vi.stubGlobal('MutationObserver', function Messages() { return { observe: vi.fn(), disconnect: vi.fn() }; });
  vi.stubGlobal('ResizeObserver', class {
    constructor(fn: () => void) { resize = fn; }
    observe = observe;
    disconnect = disconnect;
  });
  trackMachineStrip(frame);
  expect(observe).toHaveBeenCalledWith(bar);
  expect(setProperty).toHaveBeenLastCalledWith('--wizard-top', '55px');
  bottom = 90;
  resize();
  expect(setProperty).toHaveBeenLastCalledWith('--wizard-top', '90px');
  trackMachineStrip(frame);
  expect(disconnect).toHaveBeenCalledOnce();
  trackMachineStrip(null);
  expect(disconnect).toHaveBeenCalledTimes(2);
  vi.stubGlobal('ResizeObserver', undefined);
  bottom = -3;
  trackMachineStrip(frame);
  expect(setProperty).toHaveBeenLastCalledWith('--wizard-top', '0px');
});
