import { afterEach, expect, it, vi } from 'vitest';
import { fetchAccount } from '../src/cloud/account.ts';
import { SignInGate } from '../src/gate/SignInGate.tsx';
import { accountState, CHECKING, refreshAccount } from '../src/live/account.ts';
import type { WorkspaceModel } from '../src/workspace/model.ts';
import { all, byAttr, one, root, text } from './tree.ts';

afterEach(() => { accountState.value = CHECKING; vi.unstubAllGlobals(); });

async function outage() {
  const reload = vi.fn();
  vi.stubGlobal('location', { origin: 'https://run.synthetos.com', pathname: '/', reload });
  await refreshAccount(() => fetchAccount(async () => Response.json({ account: null, signIn: true, unavailable: true })));
  expect(accountState.value).toMatchObject({ status: 'unavailable', display: null, signIn: true });
  const live = { value: { entry: { step: 'idle' } } };
  const render = () => root(SignInGate({ model: { live } as unknown as WorkspaceModel }));
  const controls = () => all(render(), el => el.tag === 'button');
  return { reload, live, render, controls };
}

it('offers retry and local clearing inside the gate and rechecks opening and live states', async () => {
  const { reload, live, render, controls } = await outage();
  const post = vi.fn();
  vi.stubGlobal('fetch', post);
  expect(text(one(render(), byAttr('role', 'dialog')))).toContain('Sign out of Run');
  const initial = controls();
  expect(initial.map(text)).toEqual(['Retry', 'Sign out of Run']);
  (initial[0]!.props['onClick'] as () => void)();
  expect(reload).toHaveBeenCalledOnce();
  for (const step of ['opening', 'live']) {
    live.value.entry.step = step;
    expect(controls().map(c => c.props['disabled'])).toEqual([true, true]);
    for (const c of initial) await (c.props['onClick'] as () => Promise<void>)();
  }
  expect(reload).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
});

it.each([204, 503, 500])('outage sign-out handles %i and suppresses double submissions', async status => {
  const { render } = await outage();
  const post = vi.fn(async () => new Response(status === 503 ? '{"error":"revoke_unconfirmed"}' : null, { status }));
  vi.stubGlobal('fetch', post);
  const click = one(render(), byAttr('data-action', 'sign-out')).props['onClick'] as () => Promise<void>;
  await Promise.all([click(), click()]);
  expect(post).toHaveBeenCalledOnce();
  expect(accountState.value.status).toBe(status === 500 ? 'unavailable' : 'signed-out');
  if (status === 503) expect(text(render())).toContain('could not confirm');
  if (status === 500) expect(text(render())).toContain('Signing out did not complete');
});
