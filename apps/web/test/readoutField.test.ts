import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReadoutField } from '../src/workspace/views/fields/ReadoutField.tsx';
import { RowInput } from '../src/workspace/views/fields/RowInput.tsx';
import { decimalDraft } from '../src/workspace/views/fields/decimalDraft.ts';

const thickness = { label: 'Thickness', unit: 'mm', value: 6.35, min: 0.1, step: 0.05, max: 10000, error: 'At least 0.1 mm.' };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('keeps a slow draft across live renders, including the decimal point after a pause', () => {
  const save = vi.fn();
  const draft = decimalDraft(() => {});
  const render = (value = 6.35) => draft.bind({ ...thickness, value, save });
  render().edit('1');
  vi.advanceTimersByTime(500);
  expect(render().text).toBe('1');
  render().edit('12.');
  for (let i = 0; i < 5; i++) {
    vi.advanceTimersByTime(100);
    expect(render().text).toBe('12.');
  }
  vi.advanceTimersByTime(99);
  expect(save).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(save).toHaveBeenCalledExactlyOnceWith(12);
  expect(render(12).text).toBe('12.');
  render(12).edit('12.05');
  render(12).commit();
  render(12.05).blur();
  vi.advanceTimersByTime(1000);
  expect(save.mock.calls).toEqual([[12], [12.05]]);
  expect(render(20).text).toBe('20');
});

it.each(['', ' ', '-', '.', '0.09', '10001', '1mm', 'Infinity', '0x10'])('rejects %j only after commit, keeps the draft and permits correction', raw => {
  const save = vi.fn();
  const draft = decimalDraft(() => {});
  const render = () => draft.bind({ ...thickness, save });
  render().edit(raw);
  expect(render().invalid).toBe(false);
  render().blur();
  expect(render()).toMatchObject({ invalid: true, text: raw });
  expect(save).not.toHaveBeenCalled();
  render().edit('0.1');
  expect(render().invalid).toBe(false);
  render().blur();
  expect(save).toHaveBeenCalledExactlyOnceWith(0.1);
});

it('uses the current save callback without restarting the delay, and accepts signed corners', () => {
  const stale = vi.fn(), current = vi.fn();
  const draft = decimalDraft(() => {});
  draft.bind({ ...thickness, min: -10000, save: stale }).edit('-4.125');
  vi.advanceTimersByTime(590);
  draft.bind({ ...thickness, min: -10000, save: current });
  vi.advanceTimersByTime(10);
  expect(current).toHaveBeenCalledExactlyOnceWith(-4.125);
  expect(stale).not.toHaveBeenCalled();
});

it('cancels outstanding saves on disable or unmount', () => {
  const save = vi.fn();
  const draft = decimalDraft(() => {});
  draft.bind({ ...thickness, save }).edit('3');
  draft.bind({ ...thickness, save, disabled: true });
  vi.advanceTimersByTime(600);
  expect(draft.bind({ ...thickness, save }).text).toBe('6.35');
  draft.bind({ ...thickness, save }).edit('4');
  draft.cancel();
  vi.advanceTimersByTime(600);
  expect(save).not.toHaveBeenCalled();
});

it.each([ReadoutField, RowInput])('renders a labelled decimal field with limits, units, changed and disabled states', Field => {
  const html = renderToString(h(Field, { ...thickness, disabled: true, changed: true, save: vi.fn() }));
  expect(html).toMatch(/<label[^>]*>.*Thickness.*<input .*inputmode="decimal".*<\/label>/);
  for (const part of ['6.35', 'mm', 'min="0.1"', 'step="0.05"', 'disabled', 'changed']) expect(html).toContain(part);
  expect(html).not.toContain('aria-describedby');
});

it('uses the configured arrow step without rounding typed values or stepping below the minimum', () => {
  const save = vi.fn();
  const draft = decimalDraft(() => {});
  const render = () => draft.bind({ ...thickness, value: 0.1, save });
  render().nudge(-1);
  expect(render().text).toBe('0.1');
  render().nudge(1);
  expect(render().text).toBe('0.15');
  render().commit();
  expect(save).toHaveBeenCalledExactlyOnceWith(0.15);
  render().edit('0.123');
  render().commit();
  expect(save).toHaveBeenLastCalledWith(0.123);
});

it('does not save when an in-progress edit is disabled and then blurred', () => {
  const save = vi.fn();
  const draft = decimalDraft(() => {});
  const previous = draft.bind({ ...thickness, save });
  previous.edit('5');
  draft.bind({ ...thickness, disabled: true, save });
  previous.blur();
  expect(save).not.toHaveBeenCalled();
});
