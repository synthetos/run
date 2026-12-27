import { beforeEach, expect, it, vi } from 'vitest';
import { useZipAction } from '../src/projects/useZipAction.ts';

const state = vi.hoisted(() => ({
  active: true, scope: 1, busy: false,
  notice: { scope: 1, text: '', error: false },
}));
vi.mock('preact/hooks', () => ({
  useState: (initial: unknown) => typeof initial === 'boolean'
    ? [state.busy, (busy: boolean) => { state.busy = busy; }]
    : [state.notice, (notice: typeof state.notice) => { state.notice = notice; }],
}));
vi.mock('../src/projects/browserStore.ts', () => ({
  projectStore: async () => ({}),
  isActiveProjectStore: () => state.active,
  projectScope: { get value() { return state.scope; }, peek: () => state.scope },
}));

beforeEach(() => {
  state.active = true;
  state.busy = false;
  state.scope = 1;
  state.notice = { scope: 1, text: '', error: false };
});

it('reports progress, blocks another action while busy and clears the message across accounts', async () => {
  const another = vi.fn();
  await useZipAction().run(async (_, progress) => {
    progress('Packing the first project');
    expect(useZipAction()).toMatchObject({ text: 'Packing the first project', busy: true });
    await useZipAction().run(another);
    return 'Download started';
  });
  expect(another).not.toHaveBeenCalled();
  expect(useZipAction()).toMatchObject({ text: 'Download started', busy: false, error: false });
  state.scope++;
  expect(useZipAction().text).toBe('');
});

it.each([true, false])('keeps late progress and results private after a store switch, failure %s', async failure => {
  await useZipAction().run(async (_, progress) => {
    state.active = false;
    state.scope++;
    progress('private.nc');
    if (failure) throw new Error('private.nc');
    return 'private.nc';
  });
  expect(useZipAction()).toMatchObject({ text: '', busy: false, error: false });
  expect(state.notice.text).toBe('');
});

it('shows the active error and supports a successful retry', async () => {
  await useZipAction().run(async () => { throw new Error('Invalid ZIP'); });
  expect(useZipAction()).toMatchObject({ error: true, text: 'Invalid ZIP', busy: false });
  await useZipAction().run(async () => 'Imported');
  expect(useZipAction()).toMatchObject({ error: false, text: 'Imported' });
});
