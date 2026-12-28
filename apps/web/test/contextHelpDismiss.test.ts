import { afterEach, expect, it, vi } from 'vitest';
import { ContextHelp } from '../src/shell/ContextHelp.tsx';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount() {
  const events = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('window', events);
  vi.stubGlobal('document', { ...events, activeElement: null });
  vi.useFakeTimers();
  const copy = { matches: () => true, hidePopover: vi.fn() };
  const root = { matches: () => false, contains: () => false, querySelector: () => copy, isConnected: true };
  const render = () => ContextHelp({ id: 'coolant-help', label: 'Help' }) as unknown as {
    ref: (node: typeof root | null) => void;
    props: { onMouseLeave: (event: { currentTarget: typeof root }) => void };
  };
  const first = render();
  first.ref(root);
  first.props.onMouseLeave({ currentTarget: root });
  vi.advanceTimersByTime(60);
  first.ref(null);
  const next = render();
  next.ref(root);
  return { root, copy, next };
}

it('dismisses hovered help after leaving even if the same element gets a new ref', () => {
  const { copy } = mount();
  vi.advanceTimersByTime(60);
  expect(copy.hidePopover).toHaveBeenCalledOnce();
});

it('respects focus and the latest leave deadline across a render', () => {
  const { root, copy, next } = mount();
  next.props.onMouseLeave({ currentTarget: root });
  vi.advanceTimersByTime(60);
  expect(copy.hidePopover).not.toHaveBeenCalled();
  root.contains = () => true;
  vi.advanceTimersByTime(60);
  expect(copy.hidePopover).not.toHaveBeenCalled();
});
