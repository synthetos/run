/** ROADMAP P1-05. D1 sign-in, cloud reads, C1, session recovery (T-S17) and ConnectPanel. */
import { c1Full, w7 } from '@synthetos/safety';
import { h } from 'preact';
import { describe, expect, it } from 'vitest';
import { fetchFirmwareImage, fetchIdentity, fetchSafetyAdvisory, type FirmwareImageProgress } from '../src/cloud/live.ts';
import { AuthGate, IDENTITY_GATED, NEVER_GATED, RUN_SESSION_PROVIDER, providersFor, type IdentityProvider } from '../src/live/authGate.ts';
import { C1_TEXT_VERSION, c1FormFor, c1Key, recordC1 } from '../src/live/c1.ts';
import { ConnectPanel, refusalText } from '../src/live/ConnectPanel.tsx';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { leaveFullscreen } from '../src/live/fullscreen.ts';
import { LIVE_MARKER_KEY, cleanDisconnect, clearLive, installLiveLifecycle, markLive, previousSessionEnded } from '../src/live/liveMarker.ts';
import { MachineStrip } from '../src/workspace/MachineStrip.ts';
import { INITIAL_LIVE_VIEW } from '../src/workspace/model.ts';
import { stripStatus } from '../src/workspace/status.ts';
import { DAY1, DAY2, SHA, provider } from './liveEntryFixtures.ts';
import { all, byAttr, root, text } from './tree.ts';

// ---------------------------------------------------------------- D1 sign-in

describe('D1 sign-in gate (RUN_PLAN §2.2, D41, accepted 2026-11-02)', () => {
  it('G and the never-gated list are disjoint; a non-G action given to check is refused, never passed', async () => {
    expect(IDENTITY_GATED.filter((a) => (NEVER_GATED as readonly string[]).includes(a))).toEqual([]);
    const gate = new AuthGate([provider('bench', () => ({ provider: 'bench', subject: 'x' }))]);
    expect(await gate.check('stopJob' as never)).toEqual({ allowed: false, reason: 'signed-out' });
  });

  it('signed out (no provider says yes): Connect is refused; a provider claiming another kind does not count', async () => {
    expect(await new AuthGate([]).check('connect')).toEqual({ allowed: false, reason: 'signed-out' });
    expect(await new AuthGate([RUN_SESSION_PROVIDER]).check('connect')).toEqual({ allowed: false, reason: 'signed-out' });
    const liar = provider('run-session', () => ({ provider: 'bench', subject: 'x' }));
    expect(await new AuthGate([liar]).check('connect')).toEqual({ allowed: false, reason: 'signed-out' });
    const thrower: IdentityProvider = { kind: 'run-session', current: () => Promise.reject(new Error('down')) };
    expect(await new AuthGate([thrower]).check('connect')).toEqual({ allowed: false, reason: 'signed-out' });
  });

  it('providers: every hosted page accepts only the run session (staging too since OD-40); the bench channel only its bench identity', () => {
    const release = { kind: 'release' as const, benchIdentity: null };
    const session = provider('run-session', () => ({ provider: 'run-session', subject: 'o' }));
    expect(providersFor(release, 'production', session)).toEqual([session]);
    expect(providersFor(release, null, session)).toEqual([session]);
    expect(providersFor(release, 'staging', session)).toEqual([session]);
    expect(providersFor(release, 'staging').map((p) => p.kind)).toEqual(['run-session']);
    const bench = { kind: 'bench' as const, current: () => Promise.resolve({ provider: 'bench' as const, subject: 'b' }) };
    expect(providersFor({ kind: 'bench', benchIdentity: bench }, 'staging', session)).toEqual([bench]);
    expect(providersFor({ kind: 'bench', benchIdentity: null }, 'staging', session)).toEqual([]);
  });
});

describe('cloud reads', () => {
  it('fetch the advisory and identity with no-store and parse strictly', async () => {
    const seen: [string, RequestInit][] = [];
    const ok = (status: number, body: unknown) => (url: string, init: RequestInit) => {
      seen.push([url, init]);
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    };
    expect(await fetchSafetyAdvisory(ok(200, { a: 1 }))).toEqual({ ok: true, body: { a: 1 } });
    expect(await fetchSafetyAdvisory(ok(404, {}))).toEqual({ ok: false });
    expect(await fetchSafetyAdvisory(() => Promise.reject(new Error('offline')))).toEqual({ ok: false });
    expect(await fetchIdentity(ok(200, { identity: { provider: 'run-session', subject: 'o' } }))).toEqual({ provider: 'run-session', subject: 'o' });
    expect(await fetchIdentity(ok(401, { identity: null }))).toBeNull();
    expect(await fetchIdentity(ok(200, { identity: { provider: 'bench', subject: 'o' } }))).toBeNull();
    expect(await fetchIdentity(ok(200, { identity: { provider: 'access', subject: 'o' } }))).toBeNull();
    expect(await fetchIdentity(ok(200, { identity: { provider: 'run-session', subject: '' } }))).toBeNull();
    expect(seen.map(([u, i]) => [u, i.cache])).toEqual([
      ['/safety-advisory.json', 'no-store'],
      ['/safety-advisory.json', 'no-store'],
      ['/api/identity', 'no-store'],
      ['/api/identity', 'no-store'],
      ['/api/identity', 'no-store'],
      ['/api/identity', 'no-store'],
      ['/api/identity', 'no-store'],
    ]);
  });

  it('fetch a release image from this origin in chunks with progress, capped at the listed size, same-origin, no redirects', async () => {
    const seen: [string, RequestInit][] = [];
    const chunks = (parts: readonly string[], headers: Record<string, string> = {}, status = 200) => (url: string, init: RequestInit) => {
      seen.push([url, init]);
      const enc = new TextEncoder();
      let i = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (i < parts.length) c.enqueue(enc.encode(parts[i++] as string));
          else c.close();
        },
      });
      return Promise.resolve(new Response(body, { status, headers }));
    };
    const progress: FirmwareImageProgress[] = [];
    const got = await fetchFirmwareImage('/firmware/synthetos/TinyG/440.21/tinyg-440.21.hex', 16, (p) => progress.push(p), chunks([':0200', '0004', '0000FA\n'], { 'content-length': '16' }));
    expect(got).toEqual({ ok: true, bytes: new TextEncoder().encode(':020000040000FA\n') });
    expect(got.ok && new TextDecoder().decode(got.bytes)).toBe(':020000040000FA\n');
    expect(progress).toEqual([
      { received: 0, total: 16 },
      { received: 5, total: 16 },
      { received: 9, total: 16 },
      { received: 16, total: 16 },
    ]);
    expect(seen[0]?.[0]).toBe('/firmware/synthetos/TinyG/440.21/tinyg-440.21.hex');
    expect(seen[0]?.[1]).toMatchObject({ credentials: 'same-origin', redirect: 'error' });
    // Longer than the listed size: refused while reading, or at once by content-length.
    expect(await fetchFirmwareImage('/firmware/sim/sim-edge-next-450.02.hex', 8, undefined, chunks([':0200', '0004', '0000FA\n']))).toEqual({ ok: false, reason: 'too-large' });
    expect(await fetchFirmwareImage('/firmware/sim/sim-edge-next-450.02.hex', 8, undefined, chunks([':02'], { 'content-length': '9' }))).toEqual({ ok: false, reason: 'too-large' });
    // Not served (404), a network error, and paths that are not a listed image's.
    expect(await fetchFirmwareImage('/firmware/tinyg-440.21.hex', 100, undefined, chunks([], {}, 404))).toEqual({ ok: false, reason: 'not-served' });
    expect(await fetchFirmwareImage('/firmware/tinyg-440.21.hex', 100, undefined, () => Promise.reject(new Error('offline')))).toEqual({ ok: false, reason: 'failed' });
    for (const bad of ['/firmware/../x.hex', '/firmware//x.hex', '/api/x.hex', 'https://evil.example/x.hex', '/firmware/x.bin', '/firmware/.hex']) {
      expect(await fetchFirmwareImage(bad, 100, undefined, chunks(['x'])), bad).toEqual({ ok: false, reason: 'not-served' });
    }
    expect(seen).toHaveLength(4);
  });
});

// ------------------------------------------------------------------------ C1

describe('C1 once per browser (SAFETY §6 C1 as amended, OD-30)', () => {
  it('the full list the first time; once accepted, nothing again: not later that day, not the next day, not after a text change', async () => {
    const store = memoryDeviceSafety();
    expect(await c1FormFor(store)).toBe('full');
    await recordC1(store, 'full', DAY1);
    expect(store.data.has(c1Key(C1_TEXT_VERSION, DAY1))).toBe(true);
    expect(await c1FormFor(store)).toBe('none');
    // A record of an older wording still counts: the owner's "never show this to anyone after the first set".
    const older = memoryDeviceSafety();
    await recordC1(older, 'full', DAY1, 'older-wording');
    expect(await c1FormFor(older)).toBe('none');
    // Nothing is recorded when nothing was shown.
    const none = memoryDeviceSafety();
    await recordC1(none, 'none', DAY2);
    expect(none.data.size).toBe(0);
  });

  it('an unreadable store gives the full list (the safe side)', async () => {
    const broken = { ...memoryDeviceSafety(), keys: () => Promise.reject(new Error('blocked')) };
    expect(await c1FormFor(broken)).toBe('full');
  });
});

// ------------------------------------------------------------------- W6

describe('W6 and the liveSession marker (T-S17)', () => {
  it('a marker or a discarded page shows W6; a clean Disconnect removes the marker; an unreadable store shows W6', async () => {
    const store = memoryDeviceSafety();
    expect(await previousSessionEnded(store, false)).toBe(false);
    expect(await previousSessionEnded(store, true)).toBe(true);
    await markLive(store, DAY1);
    expect(await previousSessionEnded(store, false)).toBe(true);
    await clearLive(store);
    expect(await previousSessionEnded(store, false)).toBe(false);
    expect(await previousSessionEnded({ ...store, get: () => Promise.reject(new Error('x')) }, false)).toBe(true);
  });

  it('only a close the worker confirmed is a clean Disconnect: a refused or failed close keeps the marker and LIVE', async () => {
    const store = memoryDeviceSafety();
    await markLive(store, DAY1);
    let cleaned = 0;
    const onClean = () => void cleaned++;
    expect(await cleanDisconnect(() => Promise.resolve({ ok: false }), store, onClean)).toBe(false);
    expect(await cleanDisconnect(() => Promise.reject(new Error('worker gone')), store, onClean)).toBe(false);
    expect(store.data.has(LIVE_MARKER_KEY)).toBe(true);
    expect(cleaned).toBe(0);
    expect(await cleanDisconnect(() => Promise.resolve({ ok: true }), store, onClean)).toBe(true);
    expect(store.data.has(LIVE_MARKER_KEY)).toBe(false);
    expect(cleaned).toBe(1);
  });

  it('pagehide and freeze record the marker only while LIVE; beforeunload prompts only while LIVE', async () => {
    const listeners: Record<string, (e: Event) => void> = {};
    const target = { addEventListener: (t: string, l: (e: Event) => void) => (listeners[t] = l) };
    const store = memoryDeviceSafety();
    let live = false;
    installLiveLifecycle(target, target, store, () => live, () => DAY1);
    const unload = () => {
      let prevented = false;
      listeners['beforeunload']?.({ preventDefault: () => (prevented = true) } as unknown as Event);
      return prevented;
    };
    listeners['pagehide']?.(new Event('pagehide'));
    await Promise.resolve();
    expect(store.data.has(LIVE_MARKER_KEY)).toBe(false);
    expect(unload()).toBe(false);
    live = true;
    listeners['freeze']?.(new Event('freeze'));
    await new Promise((r) => setTimeout(r, 0));
    expect(store.data.has(LIVE_MARKER_KEY)).toBe(true);
    expect(unload()).toBe(true);
  });

  it('T-S17 (OD-18): before connecting, a previous session marks the strip but prints no W6 band; it is given after connecting', () => {
    const status = stripStatus(INITIAL_LIVE_VIEW, null);
    const bar = root(h(MachineStrip, { status, stop: null, previousSession: true }));
    expect(all(bar, byAttr('data-safety', 'W6'))).toHaveLength(0);
    expect(all(bar, byAttr('data-state', 'previous-session'))).toHaveLength(1);
    expect(all(bar, byAttr('data-safety', 'W7'))).toHaveLength(1);
    const again = root(h(MachineStrip, { status, stop: null, previousSession: false }));
    expect(all(again, byAttr('data-safety', 'W6'))).toHaveLength(0);
    expect(text(all(again, byAttr('data-safety', 'W7'))[0] as never)).toContain(w7().slice(0, 13));
  });
});

// --------------------------------------------------------- panel, fullscreen

describe('ConnectPanel and fullscreen', () => {
  const noop = () => undefined;
  const props = { advisoryBlocked: null, onConnect: noop, onConfirm: noop, onCancel: noop, onDisconnect: noop };

  it('renders C1 in full (5 boxes) from the safety strings; after the first acceptance, no list at all, only Choose port', () => {
    const full = root(h(ConnectPanel, { ...props, state: { step: 'c1', form: 'full', boxes: 5 } }));
    expect(full.props['data-c1-form']).toBe('full');
    expect(full.props['data-safety']).toBe('C1');
    expect(all(full, (e) => e.tag === 'input')).toHaveLength(5);
    expect(text(full)).toContain(c1Full().boxes[0] as string);
    const none = root(h(ConnectPanel, { ...props, state: { step: 'c1', form: 'none', boxes: 0 } }));
    expect(none.props['data-safety']).toBeUndefined();
    expect(all(none, (e) => e.tag === 'input')).toHaveLength(0);
    expect(text(none)).toContain('Choose port');
    expect(text(none)).not.toContain(c1Full().boxes[0] as string);
  });

  it('signed out shows the sign-in refusal; LIVE with a revocation shows the advisory banner and Disconnect stays', () => {
    const refused = root(h(ConnectPanel, { ...props, state: { step: 'refused', refusal: { kind: 'signed-out', signIn: true } } }));
    expect(text(refused)).toContain(refusalText({ kind: 'signed-out', signIn: true }));
    const live = root(
      h(ConnectPanel, { ...props, state: { step: 'live' }, advisoryBlocked: { ok: false, reason: 'revoked', revocation: { sha: SHA, reason: 'bug' } } }),
    );
    expect(all(live, byAttr('data-advisory', 'revoked'))).toHaveLength(1);
    expect(all(live, byAttr('data-action', 'disconnect'))).toHaveLength(1);
  });

  it('leaves fullscreen when in it, does nothing otherwise, and never throws', async () => {
    let exited = 0;
    const doc = (el: Element | null, fail = false) => ({
      fullscreenElement: el,
      exitFullscreen: () => {
        exited++;
        return fail ? Promise.reject(new Error('no')) : Promise.resolve();
      },
    });
    expect(await leaveFullscreen(doc(null))).toBe(false);
    expect(exited).toBe(0);
    expect(await leaveFullscreen(doc({} as Element))).toBe(true);
    expect(await leaveFullscreen(doc({} as Element, true))).toBe(false);
    expect(exited).toBe(2);
  });
});
