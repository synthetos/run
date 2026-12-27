import { expect, it, vi } from 'vitest';
import { lazyView } from '../src/workspace/lazyView.tsx';
import { all, one, root, text } from './tree.ts';

const state = vi.hoisted(() => ({ failed: false, retry: vi.fn() }));
vi.mock('preact/hooks', () => ({
  useEffect: () => {},
  useState: (value: unknown) => value === false ? [state.failed, state.retry] : [null, vi.fn()],
}));

it.each(['Library', 'Projects', 'Analyze', 'Preferences'])('names %s during loading and failure', name => {
  const Pane = lazyView(name, vi.fn());
  for (state.failed of [false, true]) {
    const view = root(Pane({}));
    expect(all(view, el => el.tag === 'h1').map(text)).toEqual([name]);
    expect(one(view, el => el.props['role'] === (state.failed ? 'alert' : 'status'))).toBeDefined();
  }
});

it('returns focus to the active rail button before retry removes the error panel', () => {
  state.failed = true;
  const focus = vi.fn();
  const querySelector = vi.fn(() => ({ focus }));
  const view = root(lazyView('Preferences', vi.fn())({}));
  const retry = one(view, el => el.tag === 'button').props['onClick'] as (event: unknown) => void;
  retry({ currentTarget: { ownerDocument: { querySelector } } });
  expect(querySelector).toHaveBeenCalledWith('.rail button[aria-current="page"]');
  expect(focus).toHaveBeenCalledBefore(state.retry);
  expect(state.retry).toHaveBeenCalledWith(false);
});
