/**
 * T-S145. A1-06/A1-07 in the page: the run session provider for the D1 gate, the account reads, the sign-in link, sign-out
 * refused while LIVE (T-S58), the Account panel, and the connection notice on hosts with and without sign-in.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { fetchAccount, postSignOut } from '../src/cloud/account.ts';
import { accountIdentity, accountState, CHECKING, refreshAccount, signInHref, signOut, SIGN_OUT_FAILED, SIGN_OUT_WHILE_LIVE, stateFrom } from '../src/live/account.ts';
import { AccountPanel, NOT_OFFERED, SIGNED_OUT, SIGN_IN_WHILE_LIVE, UNAVAILABLE } from '../src/live/AccountPanel.tsx';
import { AuthGate, providersFor, runSessionProvider, signInAvailable } from '../src/live/authGate.ts';
import { LiveEntry } from '../src/live/liveEntry.ts';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { ConnectPanel } from '../src/live/ConnectPanel.tsx';
import { all, byAttr, root, text } from './tree.ts';

type Fetch = (input: string, init: RequestInit) => Promise<Response>;
const replying = (status: number, body: unknown): Fetch => () => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('the run session provider (D1 gate)', () => {
  it('yields only a run-session identity, and asks every time', async () => {
    let calls = 0;
    let answer: { provider: string; subject: string } | null = { provider: 'run-session', subject: 'usr_1' };
    const gate = new AuthGate([
      runSessionProvider(() => {
        calls += 1;
        return Promise.resolve(answer);
      }),
    ]);
    expect(await gate.check('connect')).toEqual({ allowed: true, identity: { provider: 'run-session', subject: 'usr_1' } });
    answer = { provider: 'bench', subject: 'x' };
    expect(await gate.check('connect')).toEqual({ allowed: false, reason: 'signed-out' });
    answer = null;
    expect(await gate.check('jog')).toEqual({ allowed: false, reason: 'signed-out' });
    const failing = new AuthGate([runSessionProvider(() => Promise.reject(new Error('offline')))]);
    expect(await failing.check('connect')).toEqual({ allowed: false, reason: 'signed-out' });
    expect(calls).toBe(3);
  });
});

describe('the account reads', () => {
  it('signed in, signed out with sign-in offered, not offered, and a failed read', async () => {
    expect(await fetchAccount(replying(200, { account: { subject: 'usr_1', display: '@ril3y' }, signIn: true }))).toEqual({ signedIn: { subject: 'usr_1', display: '@ril3y', canConnect: false }, signIn: true, failed: false });
    expect(await fetchAccount(replying(200, { account: null, signIn: true }))).toEqual({ signedIn: null, signIn: true, failed: false });
    expect(await fetchAccount(replying(200, { account: null, signIn: false }))).toEqual({ signedIn: null, signIn: false, failed: false });
    expect(await fetchAccount(replying(200, { account: { subject: '' }, signIn: true }))).toEqual({ signedIn: null, signIn: true, failed: false });
    expect(await fetchAccount(replying(500, { error: 'x' }))).toEqual({ signedIn: null, signIn: false, failed: true });
    expect(await fetchAccount(() => Promise.reject(new Error('offline')))).toEqual({ signedIn: null, signIn: false, failed: true });
  });

  it('sign-out is a same-origin POST with the custom header, never a form', async () => {
    let seen: RequestInit | null = null;
    let url = '';
    expect(
      await postSignOut((input, init) => {
        url = input;
        seen = init;
        return Promise.resolve(new Response(null, { status: 204 }));
      }),
    ).toBe(true);
    expect(url).toBe('/auth/logout');
    expect(seen).toMatchObject({ method: 'POST', credentials: 'same-origin', headers: { 'x-synthetos-request': '1' } });
    expect(await postSignOut(() => Promise.resolve(new Response(null, { status: 403 })))).toBe(false);
    expect(await postSignOut(() => Promise.reject(new Error('offline')))).toBe(false);
  });
});

describe('the account state', () => {
  beforeEach(() => {
    accountState.value = CHECKING;
  });

  it('clears the displayed identity when a separate session read confirms revocation', async () => {
    await refreshAccount(async () => ({ signedIn: { subject: 'old', display: '@old' }, signIn: true, failed: false }));
    await fetchAccount(replying(200, { account: null, signIn: true }));
    expect(accountIdentity.value).toBeNull();
    expect(accountState.value.status).toBe('signed-out');
  });

  it('ignores a late signed-in read after revocation or local logout', async () => {
    for (const local of [false, true]) {
      let finish!: () => void;
      const stale = new Promise<void>(resolve => { finish = resolve; });
      const pending = refreshAccount(async () => {
        await stale;
        return { signedIn: { subject: 'old', display: '@old' }, signIn: true, failed: false };
      });
      if (local) await signOut(() => false, async () => true);
      else await refreshAccount(async () => ({ signedIn: null, signIn: true, failed: false }));
      finish();
      await pending;
      expect(accountIdentity.value).toBeNull();
      expect(accountState.value.status).toBe('signed-out');
    }
  });

  it('follows the reads', async () => {
    expect(stateFrom({ signedIn: { subject: 'usr_1', display: '@ril3y' }, signIn: true, failed: false })).toEqual({ status: 'signed-in', display: '@ril3y', signIn: true, message: null });
    expect(stateFrom({ signedIn: null, signIn: false, failed: true }).status).toBe('unavailable');
    await refreshAccount(() => Promise.resolve({ signedIn: null, signIn: true, failed: false }));
    expect(accountState.value).toEqual({ status: 'signed-out', display: null, signIn: true, message: null });
  });

  it('keeps a confirmed member and displayed state across a failed read', async () => {
    const member = { subject: 'alice', display: '@alice', canConnect: true };
    const state = await refreshAccount(async () => ({ signedIn: member, signIn: true, failed: false }));
    for (const signIn of [true, false]) {
      expect(await refreshAccount(async () => ({ signedIn: null, signIn, failed: true }))).toBe(state);
      expect(accountIdentity.peek()).toBe(member);
    }
  });

  it('distinguishes a local logout from an unrelated service failure', async () => {
    await refreshAccount(async () => ({ signedIn: { subject: 'user', display: '@user' }, signIn: true, failed: false }));
    expect(await postSignOut(replying(503, { error: 'unavailable' }))).toBe(false);
    const ok = await signOut(() => false, () => postSignOut(replying(503, { error: 'revoke_unconfirmed' })));
    expect(ok).toBe(false);
    expect(accountIdentity.value).toBeNull();
    expect(accountState.value).toMatchObject({ status: 'signed-out', display: null, signIn: true });
    expect(accountState.value.message).toContain('Sign out everywhere');
  });

  it('T-S58: sign-out is refused while connected, and says why; a failure is said too', async () => {
    accountState.value = { status: 'signed-in', display: '@ril3y', signIn: true, message: null };
    let posted = 0;
    const post = () => {
      posted += 1;
      return Promise.resolve(true);
    };
    expect(await signOut(() => true, post)).toBe(false);
    expect(posted).toBe(0);
    expect(accountState.value.message).toBe(SIGN_OUT_WHILE_LIVE);
    expect(await signOut(() => false, () => Promise.resolve(false))).toBe(false);
    expect(accountState.value).toMatchObject({ status: 'signed-in', message: SIGN_OUT_FAILED });
    expect(await signOut(() => false, post)).toBe(true);
    expect(accountState.value).toEqual({ status: 'signed-out', display: null, signIn: true, message: null });
  });

  it('keeps a 512-character return path and falls back to root at 513', () => {
    const path = '/' + 'a'.repeat(511);
    expect(signInHref(path)).toBe('/auth/login?return_to=' + encodeURIComponent(path));
    expect(signInHref(path + 'a')).toBe('/auth/login');
  });

  it('the sign-in link comes back only to a path the Worker accepts (T-S82)', () => {
    expect(signInHref('/')).toBe('/auth/login');
    expect(signInHref('/library')).toBe('/auth/login?return_to=%2Flibrary');
    for (const bad of ['//evil', '/\\evil', '/Library', '/a?b']) expect(signInHref(bad)).toBe('/auth/login');
  });
});

describe('the Account panel (Preferences)', () => {
  const panel = (state: Parameters<typeof AccountPanel>[0]['state'], live = false) => root(h(AccountPanel, { state, live, onSignOut: () => undefined }));

  it('signed in: the name and Sign out; while connected Sign out is disabled with the reason', () => {
    const signedIn = { status: 'signed-in' as const, display: '@ril3y', signIn: true, message: null };
    const idle = panel(signedIn);
    expect(text(idle)).toContain('Signed in as @ril3y.');
    expect(text(idle)).toContain('Sign out of Run');
    expect(text(idle)).toContain('Sign out everywhere');
    expect(text(idle)).toContain('You may still be signed in to Synthetos Accounts.');
    expect(all(idle, byAttr('data-action', 'sign-out'))[0]?.props['disabled']).toBe(false);
    const live = panel(signedIn, true);
    expect(all(live, byAttr('data-action', 'sign-out'))[0]?.props['disabled']).toBe(true);
    expect(text(live)).toContain(SIGN_OUT_WHILE_LIVE);
  });

  it('signs back in at the current path without forwarding query or fragment', () => {
    vi.stubGlobal('location', { pathname: '/library', search: '?name=value', hash: '#private' });
    try {
      const offered = panel({ status: 'signed-out', display: null, signIn: true, message: null });
      expect(all(offered, byAttr('data-action', 'sign-in'))[0]?.props['href']).toBe('/auth/login?return_to=%2Flibrary');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('T-S58: a connected signed-out page cannot navigate into sign-in', () => {
    const live = panel({ status: 'signed-out', display: null, signIn: true, message: null }, true);
    const control = all(live, byAttr('data-action', 'sign-in'))[0];
    expect(control?.props['disabled']).toBe(true);
    expect(control?.props['href']).toBeUndefined();
    expect(control?.props['title']).toBe(SIGN_IN_WHILE_LIVE);
  });

  it('signed out where sign-in is offered: a Sign in link; elsewhere one plain line', () => {
    const offered = panel({ status: 'signed-out', display: null, signIn: true, message: null });
    expect(text(offered)).toContain(SIGNED_OUT);
    expect(text(offered)).not.toContain('beta testers');
    expect(all(offered, byAttr('data-action', 'sign-in'))[0]?.props['href']).toBe('/auth/login');
    expect(text(panel({ status: 'signed-out', display: null, signIn: false, message: null }))).toContain(NOT_OFFERED);
    expect(text(panel({ status: 'unavailable', display: null, signIn: false, message: null }))).toContain(UNAVAILABLE);
    expect(text(panel(CHECKING))).toContain('Checking');
  });
});

describe('production Connect for signed-out and non-allowlisted visitors', () => {
  const props = { advisoryBlocked: null, onConnect: () => undefined, onConfirm: () => undefined, onCancel: () => undefined, onDisconnect: () => undefined };
  const refused = { step: 'refused' as const, refusal: { kind: 'signed-out' as const, signIn: false } };

  it('offers one link only where the host supports sign-in', () => {
    const plain = root(h(ConnectPanel, { ...props, state: refused }));
    expect(text(plain)).toContain('Sign-in is unavailable on this site.');
    expect(all(plain, byAttr('data-action', 'sign-in'))).toHaveLength(0);
    const offered = root(h(ConnectPanel, { ...props, state: refused, signInHref: '/auth/login' }));
    expect(text(offered)).toContain('GitHub account');
    expect(text(offered)).toContain('Accounts are invite-only for now.');
    expect(text(offered)).not.toMatch(/coming soon|beta testers|unavailable/i);
    expect(all(offered, byAttr('data-action', 'sign-in')).map((n) => n.props['href'])).toEqual(['/auth/login']);
  });

  it('where the host offers sign-in, the refusal offers Sign in', () => {
    const state = { step: 'refused' as const, refusal: { kind: 'signed-out' as const, signIn: true } };
    expect(all(root(h(ConnectPanel, { ...props, state, signInHref: '/auth/login' })), byAttr('data-action', 'sign-in'))).toHaveLength(1);
    expect(all(root(h(ConnectPanel, { ...props, state })), byAttr('data-action', 'sign-in'))).toHaveLength(0);
  });
});

describe('OD-29: production Connect for the users accounts admits, and nobody else', () => {
  const release = { kind: 'release' as const, benchIdentity: null };

  function production(identity: { provider: string; subject: string } | null) {
    const calls: string[] = [];
    const providers = providersFor(release, 'production', runSessionProvider(() => Promise.resolve(identity)));
    const entry = new LiveEntry({
      auth: new AuthGate(providers),
      checkAdvisory: () => {
        calls.push('advisory');
        return Promise.resolve({ ok: true, source: 'fetched' });
      },
      store: memoryDeviceSafety(),
      now: () => new Date('2026-11-09T12:00:00Z'),
      choosePort: () => Promise.resolve({ ok: false, message: 'not in this test' }),
      open: () => Promise.resolve({ ok: false, message: 'not in this test' }),
      leaveFullscreen: () => Promise.resolve(),
      unlockAlarm: () => undefined,
      onLive: () => undefined,
    });
    return { entry, calls, providers };
  }

  it('a signed-in allowlisted user (a run session exists) goes on to the advisory and C1', async () => {
    const t = production({ provider: 'run-session', subject: 'usr_01JTESTUSER0000000000000000' });
    await t.entry.begin();
    expect(t.calls).toEqual(['advisory']);
    expect(t.entry.state.step).toBe('c1');
  });

  it('signed out, or not admitted by accounts (no run session), is refused with the accounts notice; another identity kind never counts there', async () => {
    for (const identity of [null, { provider: 'bench', subject: 'x' }]) {
      const t = production(identity);
      expect(t.providers.map((p) => p.kind)).toEqual(['run-session']);
      expect(signInAvailable(t.providers)).toBe(false);
      await t.entry.begin();
      expect(t.calls).toEqual([]);
      expect(t.entry.state).toEqual({ step: 'refused', refusal: { kind: 'signed-out', signIn: false } });
    }
  });
});
