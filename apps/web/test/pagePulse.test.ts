import { expect, it, vi } from 'vitest';
import { startPagePulse, tellLeaving } from '../src/machine-worker/pagePulse.ts';

it('sends initial visibility, changes and one visible pulse per 500 ms with the current epoch', () => {
  vi.useFakeTimers();
  try {
    const page = Object.assign(new EventTarget(), { hidden: false });
    const postMessage = vi.fn();
    const bind = startPagePulse({ postMessage }, page);
    bind(1, true);
    vi.advanceTimersByTime(499);
    expect(postMessage).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    bind(2, true);
    bind(2, true);
    vi.advanceTimersByTime(15000);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(postMessage.mock.calls.map(([m]) => [m.epoch, m.sequence, m.visible])).toEqual([
      [0, 1, true], [1, 2, true], [1, 3, true], [1, 4, false], [2, 5, false], [2, 6, true],
    ]);
  } finally { vi.useRealTimers(); }
});

it('cancels the interval at disconnect and restarts on a new session', () => {
  vi.useFakeTimers();
  try {
    const page = Object.assign(new EventTarget(), { hidden: false });
    const postMessage = vi.fn();
    const bind = startPagePulse({ postMessage }, page);
    bind(1, true);
    bind(1, false);
    expect(vi.getTimerCount()).toBe(0);
    const count = postMessage.mock.calls.length;
    vi.advanceTimersByTime(1000);
    expect(postMessage).toHaveBeenCalledTimes(count);
    bind(2, true);
    expect(vi.getTimerCount()).toBe(1);
  } finally { vi.useRealTimers(); }
});

function leavingPage(navigation: EventTarget | undefined) {
  const win = new EventTarget();
  const postMessage = vi.fn();
  tellLeaving({ postMessage }, win, navigation);
  return { postMessage, hide: (persisted: boolean) => win.dispatchEvent(Object.assign(new Event('pagehide'), { persisted })) };
}
const navigate = (sameDocument: boolean, downloadRequest: string | null = null) => Object.assign(new Event('navigate'), { destination: { sameDocument }, downloadRequest });

it('says that the page is closing, and nothing when it is only put aside', () => {
  const { postMessage, hide } = leavingPage(new EventTarget());
  hide(true);
  expect(postMessage).not.toHaveBeenCalled();
  hide(false);
  expect(postMessage.mock.calls).toEqual([[{ kind: 'pageLeaving' }, []]]);
});

it('says nothing at a reload or a link to another page, also when the page changes its own address on the way out', () => {
  const navigation = new EventTarget();
  const { postMessage, hide } = leavingPage(navigation);
  navigation.dispatchEvent(navigate(false));
  hide(false);
  // Chrome reports the reload as dropped here (navigateerror), and then leaves all the same.
  navigation.dispatchEvent(new Event('navigateerror'));
  navigation.dispatchEvent(navigate(true));
  hide(false);
  expect(postMessage).not.toHaveBeenCalled();
});

it.each([['a step within the page', navigate(true)], ['a saved file', navigate(false, 'project.zip')]])('%s is not leaving: closing the tab after it is said', (_, event) => {
  const navigation = new EventTarget();
  const { postMessage, hide } = leavingPage(navigation);
  navigation.dispatchEvent(event);
  hide(false);
  expect(postMessage).toHaveBeenCalledTimes(1);
});

it('a reload that never came no longer counts after 10 seconds', () => {
  vi.useFakeTimers();
  try {
    const navigation = new EventTarget();
    const { postMessage, hide } = leavingPage(navigation);
    navigation.dispatchEvent(navigate(false));
    vi.advanceTimersByTime(9_999);
    hide(false);
    expect(postMessage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    hide(false);
    expect(postMessage).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it('says nothing where a reload cannot be told from closing', () => {
  const { postMessage, hide } = leavingPage(undefined);
  hide(false);
  expect(postMessage).not.toHaveBeenCalled();
});
