import { afterEach, expect, it, vi } from 'vitest';
import { cycleTab } from '../src/workspace/dialogs/cycleTab.ts';

afterEach(() => vi.unstubAllGlobals());

it('wraps the visible controls in both directions, including from the initial heading', () => {
  class Control {
    tabIndex = 0;
    focus = vi.fn();
    matches = () => false;
    closest = () => null;
    getClientRects = () => [1];
  }
  const first = new Control(), last = new Control(), heading = new Control();
  const hidden = Object.assign(new Control(), { getClientRects: () => [] });
  const disabled = Object.assign(new Control(), { matches: () => true });
  const card = Object.assign(new Control(), { querySelectorAll: () => [hidden, first, last, disabled] });
  vi.stubGlobal('HTMLElement', Control);
  function press(target: Control, shiftKey: boolean, key = 'Tab') {
    const preventDefault = vi.fn();
    cycleTab({ currentTarget: card, target, key, shiftKey, preventDefault } as unknown as KeyboardEvent);
    return preventDefault;
  }
  expect(press(last, false)).toHaveBeenCalledOnce();
  expect(first.focus).toHaveBeenCalledOnce();
  expect(press(first, true)).toHaveBeenCalledOnce();
  expect(press(heading, true)).toHaveBeenCalledOnce();
  expect(last.focus).toHaveBeenCalledTimes(2);
  expect(press(first, false)).not.toHaveBeenCalled();
  expect(press(last, false, 'Escape')).not.toHaveBeenCalled();
});
