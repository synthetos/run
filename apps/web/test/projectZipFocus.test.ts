import { afterEach, expect, it, vi } from 'vitest';
import { ProjectsMenu } from '../src/projects/projectsMenu.tsx';
import { byAttr, one, root } from './tree.ts';

const refs = vi.hoisted(() => vi.fn((current: unknown) => ({ current })));
const run = vi.hoisted(() => vi.fn());
vi.mock('../src/projects/useZipAction.ts', () => ({
  useZipAction: () => ({ busy: false, text: '', error: false, run }),
}));
vi.mock('preact/hooks', async original => ({
  ...await original<typeof import('preact/hooks')>(),
  useState: () => [true, vi.fn()],
  useEffect: vi.fn(),
  useRef: refs,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(['body', 'another control', 'removed button'])('returns focus to More only if the download lost it — %s', async destination => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(16), 16));
  const button = { focus: vi.fn(), isConnected: true, disabled: false };
  const page = { body: {}, activeElement: button as object };
  vi.stubGlobal('document', page);
  refs.mockReturnValueOnce({ current: button });
  const tree = root(ProjectsMenu({ disabled: false, empty: false, onImported: vi.fn(), action: { busy: false, run, text: '', error: false } }));
  expect(one(tree, byAttr('data-project-more', '')).tag).toBe('button');
  const click = one(tree, byAttr('data-action', 'project-download-all')).props['onClick'];
  let finish!: () => void;
  const download = new Promise<void>(resolve => { finish = resolve; });
  run.mockReturnValueOnce(download);
  (click as (event: unknown) => void)({ currentTarget: {} });
  button.disabled = true;
  page.activeElement = page.body;
  await vi.runAllTimersAsync();
  expect(button.focus).not.toHaveBeenCalled();
  finish();
  await download;
  button.disabled = false;
  if (destination === 'another control') page.activeElement = {};
  if (destination === 'removed button') button.isConnected = false;
  await vi.runAllTimersAsync();
  expect(button.focus).toHaveBeenCalledTimes(destination === 'body' ? 1 : 0);
});
