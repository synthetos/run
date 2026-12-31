/** ROADMAP P1-05. Advisory verification and LIVE entry (T-S31, T-S75). */
import { ADVISORY_PAYLOAD_FORMAT, SAFETY_ADVISORY_FORMAT } from '@synthetos/protocol';
import { c1Full } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import { type AdvisoryFetch } from '../src/cloud/live.ts';
import { ADVISORY_CACHE_KEY, ADVISORY_MAX_CACHE_AGE_MS, ADVISORY_POLL_MS, AdvisoryPoller, checkAdvisory, type AdvisoryDeps } from '../src/live/advisoryGate.ts';
import { AuthGate, NEVER_GATED, type Identity, type IdentityProvider } from '../src/live/authGate.ts';
import { C1_TEXT_VERSION, c1FormFor, c1Key, recordC1 } from '../src/live/c1.ts';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { LiveEntry, type LiveEntryDeps, type PortChoice } from '../src/live/liveEntry.ts';
import { LiveGates } from '../src/live/liveGates.ts';
import { LIVE_MARKER_KEY } from '../src/live/liveMarker.ts';
import { DAY1, DAY2, SHA, provider } from './liveEntryFixtures.ts';

const PORT: PortChoice = Object.freeze({ usbVendorId: 0x0403, usbProductId: 0x6015, grantIndex: 0 });

// ------------------------------------------------------------- signed advisory

async function signer() {
  const advisory = async (revoked: { sha: string; reason: string }[] = [], expires = '2026-12-01T00:00:00Z') => ({ format: SAFETY_ADVISORY_FORMAT, advisories: [{ format: ADVISORY_PAYLOAD_FORMAT, env: 'staging', issued: '2026-10-01T00:00:00Z', expires, revoked }] });
  return { advisory };
}

function advisoryDeps(over: Partial<AdvisoryDeps> & Pick<AdvisoryDeps, 'fetchAdvisory'>): AdvisoryDeps {
  return { store: memoryDeviceSafety(), environment: 'staging', appSha: SHA, now: () => DAY1, ...over };
}

const offline = (): Promise<AdvisoryFetch> => Promise.resolve({ ok: false });
const serve = (body: unknown) => (): Promise<AdvisoryFetch> => Promise.resolve({ ok: true, body });

describe('advisory gate (H27, T-S31, T-S75)', () => {
  it('a verified fetch passes and is cached as the raw signed file', async () => {
    const s = await signer();
    const file = await s.advisory();
    const store = memoryDeviceSafety();
    expect(await checkAdvisory(advisoryDeps({ fetchAdvisory: serve(file), store }))).toEqual({ ok: true, source: 'fetched' });
    expect(store.data.get(ADVISORY_CACHE_KEY)).toEqual({ file, fetchedAt: DAY1.getTime() });
  });

  it('T-S31: a revoked build, an unverifiable file, or the wrong environment refuses, and nothing is cached', async () => {
    const s = await signer();
    const store = memoryDeviceSafety();
    const revoked = await checkAdvisory(advisoryDeps({ fetchAdvisory: serve(await s.advisory([{ sha: SHA, reason: 'stop bug' }])), store }));
    expect(revoked).toMatchObject({ ok: false, reason: 'revoked', revocation: { reason: 'stop bug' } });
    expect(await checkAdvisory(advisoryDeps({ fetchAdvisory: serve({ format: 'nope' }), store }))).toMatchObject({ ok: false, reason: 'unverifiable' });
    expect(await checkAdvisory(advisoryDeps({ fetchAdvisory: serve(await s.advisory()), store, environment: null }))).toMatchObject({
      ok: false,
      reason: 'unverifiable',
      rejection: 'no-environment',
    });
    expect(store.data.has(ADVISORY_CACHE_KEY)).toBe(false);
  });

  it('a fetched file that does not verify never falls back to a good cache', async () => {
    const s = await signer();
    const store = memoryDeviceSafety({ [ADVISORY_CACHE_KEY]: { file: await s.advisory(), fetchedAt: DAY1.getTime() } });
    expect(await checkAdvisory(advisoryDeps({ fetchAdvisory: serve({ junk: true }), store }))).toMatchObject({ ok: false, reason: 'unverifiable' });
  });

  it('offline: the cache is used while younger than 7 days, then LIVE is refused; no cache refuses; a clock moved back refuses', async () => {
    const s = await signer();
    const fetchedAt = DAY1.getTime();
    const store = memoryDeviceSafety({ [ADVISORY_CACHE_KEY]: { file: await s.advisory(), fetchedAt } });
    const at = (ms: number) => advisoryDeps({ fetchAdvisory: offline, store, now: () => new Date(ms) });
    expect(await checkAdvisory(at(fetchedAt + ADVISORY_MAX_CACHE_AGE_MS - 1))).toEqual({ ok: true, source: 'cache' });
    expect(await checkAdvisory(at(fetchedAt + ADVISORY_MAX_CACHE_AGE_MS))).toEqual({ ok: false, reason: 'offline-cache-too-old' });
    expect(await checkAdvisory(at(fetchedAt - 1))).toEqual({ ok: false, reason: 'offline-cache-too-old' });
    expect(await checkAdvisory(advisoryDeps({ fetchAdvisory: offline }))).toEqual({ ok: false, reason: 'offline-no-cache' });
  });

  it('T-S75: an expired cached advisory fails closed even inside the 7 days; a cached revocation still refuses', async () => {
    const s = await signer();
    const now = new Date('2026-11-30T23:00:00Z');
    const expired = memoryDeviceSafety({ [ADVISORY_CACHE_KEY]: { file: await s.advisory([], '2026-11-30T12:00:00Z'), fetchedAt: now.getTime() - 1000 } });
    expect(await checkAdvisory(advisoryDeps({ fetchAdvisory: offline, store: expired, now: () => now }))).toMatchObject({
      ok: false,
      reason: 'unverifiable',
      rejection: 'expired',
    });
    const revoked = memoryDeviceSafety({ [ADVISORY_CACHE_KEY]: { file: await s.advisory([{ sha: SHA, reason: 'r' }]), fetchedAt: DAY1.getTime() } });
    expect(await checkAdvisory(advisoryDeps({ fetchAdvisory: offline, store: revoked }))).toMatchObject({ ok: false, reason: 'revoked' });
  });
});

describe('Live advisory polling', () => {
  it('T-S75: a revocation while LIVE (15-minute poll) denies Arm/Start and jog, never Pause, Stop or Disconnect, and sends the worker nothing', async () => {
    const s = await signer();
    let body: unknown = await s.advisory();
    const intervals: { fn: () => void; ms: number }[] = [];
    const changes: unknown[] = [];
    const poller = new AdvisoryPoller(
      advisoryDeps({ fetchAdvisory: () => Promise.resolve({ ok: true, body }) }),
      { setInterval: (fn, ms) => intervals.push({ fn, ms }), clearInterval: () => undefined },
      (b) => changes.push(b),
    );
    poller.start();
    expect(intervals.map((i) => i.ms)).toEqual([ADVISORY_POLL_MS]);
    const signedIn: IdentityProvider = { kind: 'run-session', current: () => Promise.resolve({ provider: 'run-session', subject: 'o' }) };
    const gates = new LiveGates(new AuthGate([signedIn]), () => poller.blocked);
    await poller.tick();
    expect(await gates.check('armOrStart')).toEqual({ allowed: true });

    body = await s.advisory([{ sha: SHA, reason: 'withdrawn' }]);
    await poller.tick();
    expect(changes).toHaveLength(1);
    expect(await gates.check('armOrStart')).toMatchObject({ allowed: false, reason: 'advisory' });
    expect(await gates.check('jog')).toMatchObject({ allowed: false, reason: 'advisory' });
    for (const a of NEVER_GATED) expect(await gates.check(a), a).toEqual({ allowed: true });
    // A revocation is sticky for the session, even if a later fetch drops it.
    body = await s.advisory();
    await poller.tick();
    expect(await gates.check('jog')).toMatchObject({ allowed: false, reason: 'advisory' });
  });

  it('while LIVE, an advisory that can no longer be verified also blocks new Arm/Start and jog, and clears when it verifies again', async () => {
    const s = await signer();
    let body: unknown = { broken: true };
    const poller = new AdvisoryPoller(advisoryDeps({ fetchAdvisory: () => Promise.resolve({ ok: true, body }) }), {
      setInterval: () => 1,
      clearInterval: () => undefined,
    });
    await poller.tick();
    expect(poller.blocked).toMatchObject({ reason: 'unverifiable' });
    body = await s.advisory();
    await poller.tick();
    expect(poller.blocked).toBeNull();
  });
});

// -------------------------------------------------------------- LIVE entry

interface Harness {
  readonly entry: LiveEntry;
  readonly calls: string[];
  readonly store: ReturnType<typeof memoryDeviceSafety>;
  identity: Identity | null;
}

function harness(over: Partial<LiveEntryDeps> = {}, store = memoryDeviceSafety(), now = () => DAY1): Harness {
  const calls: string[] = [];
  const h: Harness = {
    calls,
    store,
    identity: { provider: 'bench', subject: 'owner' },
    entry: undefined as unknown as LiveEntry,
  };
  const auth = new AuthGate([
    {
      kind: 'bench',
      current: () => {
        calls.push('auth');
        return Promise.resolve(h.identity);
      },
    },
  ]);
  (h as { entry: LiveEntry }).entry = new LiveEntry({
    auth,
    checkAdvisory: () => {
      calls.push('advisory');
      return Promise.resolve({ ok: true, source: 'fetched' });
    },
    store,
    now,
    choosePort: () => {
      calls.push('choosePort');
      return Promise.resolve({ ok: true, port: PORT });
    },
    open: (port) => {
      calls.push(`open:${port.usbVendorId}`);
      return Promise.resolve({ ok: true });
    },
    leaveFullscreen: () => {
      calls.push('leaveFullscreen');
      return Promise.resolve();
    },
    unlockAlarm: () => calls.push('unlockAlarm'),
    onLive: () => calls.push('onLive'),
    ...over,
  });
  return h;
}

describe('LiveEntry', () => {
  it('a remembered C1 never opens the chooser before identity; refusal after a choice releases its watcher', async () => {
    const store = memoryDeviceSafety();
    await recordC1(store, 'full', DAY1);
    const signedOut = harness({}, store);
    signedOut.identity = null;
    await signedOut.entry.begin();
    expect(signedOut.calls).not.toContain('choosePort');
    let released = 0;
    const t = harness({ choosePort: () => {
      t.identity = null;
      return Promise.resolve({ ok: true, port: PORT, release: () => { released++; } });
    } }, store);
    await t.entry.begin();
    await t.entry.confirm([]);
    expect(t.entry.state).toMatchObject({ step: 'refused', refusal: { kind: 'signed-out' } });
    expect(released).toBe(1);
    expect(t.calls.some(c => c.startsWith('open:'))).toBe(false);
  });
  it('signed out: Connect is refused before the advisory, C1 or the chooser', async () => {
    const t = harness();
    t.identity = null;
    await t.entry.begin();
    expect(t.entry.state).toEqual({ step: 'refused', refusal: { kind: 'signed-out', signIn: true } });
    expect(t.calls).toEqual(['unlockAlarm', 'auth']);
  });

  it('T-S31: an advisory refusal stops entry before C1 and the chooser', async () => {
    const t = harness({ checkAdvisory: () => Promise.resolve({ ok: false, reason: 'offline-no-cache' }) });
    await t.entry.begin();
    expect(t.entry.state).toMatchObject({ step: 'refused', refusal: { kind: 'advisory', check: { reason: 'offline-no-cache' } } });
    expect(t.calls).not.toContain('choosePort');
  });

  it('unlocks the alarm synchronously inside the Connect click, before any await (T-S30)', () => {
    const t = harness();
    void t.entry.begin();
    // Before the identity read, and before begin() first yields.
    expect(t.calls[0]).toBe('unlockAlarm');
  });

  it('C1 must have every box ticked; the chooser is never shown otherwise', async () => {
    const t = harness();
    await t.entry.begin();
    expect(t.entry.state).toEqual({ step: 'c1', form: 'full', boxes: c1Full().boxes.length });
    await t.entry.confirm([true, true, true, true, false]);
    expect(t.entry.state).toEqual({ step: 'refused', refusal: { kind: 'c1-incomplete' } });
    expect(t.calls).not.toContain('choosePort');
    expect(await c1FormFor(t.store)).toBe('full');
  });

  it('happy path: chooser called synchronously in the confirm click, fullscreen left, port opened, marker written, poll started', async () => {
    const t = harness();
    await t.entry.begin();
    const done = t.entry.confirm([true, true, true, true, true]);
    // Synchronously, so requestPort() still has this click's user activation.
    expect(t.calls.slice(-2)).toEqual(['choosePort', 'leaveFullscreen']);
    await done;
    expect(t.entry.state).toEqual({ step: 'live' });
    expect(t.calls).toEqual(['unlockAlarm', 'auth', 'advisory', 'choosePort', 'leaveFullscreen', 'auth', `open:${PORT.usbVendorId}`, 'onLive']);
    expect(t.store.data.get((await t.store.keys(LIVE_MARKER_KEY))[0]!)).toEqual({ since: DAY1.toISOString() });
  });
});

describe('LiveEntry: reconnect and chooser cancellation', () => {
  it('after the first acceptance reconnect checks identity, then offers Choose port with no repeated checklist', async () => {
    const store = memoryDeviceSafety();
    let now = DAY1;
    const t = harness({}, store, () => now);
    await t.entry.begin();
    await t.entry.confirm([true, true, true, true, true]);
    t.entry.reset();
    now = DAY2;
    const from = t.calls.length;
    const done = t.entry.begin();
    // No chooser until the asynchronous identity check completes.
    expect(t.calls.slice(from, from + 2)).toEqual(['unlockAlarm', 'auth']);
    await done;
    expect(t.entry.state).toEqual({ step: 'c1', form: 'none', boxes: 0 });
    await t.entry.confirm([]);
    expect(t.entry.state).toEqual({ step: 'live' });
    expect([...store.data.keys()].filter((k) => k.startsWith('ack.safety@'))).toEqual([c1Key(C1_TEXT_VERSION, DAY1)]);
  });

  it('a remembered C1 always uses one plain Choose port click after identity, with no checklist', async () => {
    const store = memoryDeviceSafety();
    await recordC1(store, 'full', DAY1);
    const ready = harness({}, store);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await ready.entry.begin();
    expect(ready.entry.state).toEqual({ step: 'c1', form: 'none', boxes: 0 });
    await ready.entry.confirm([]);
    expect(ready.entry.state).toEqual({ step: 'live' });
    expect(ready.calls).not.toContain('c1');
    // Connect clicked before the record was read: no C1 list, one Choose port click.
    const early = harness({}, store);
    await early.entry.begin();
    expect(early.entry.state).toEqual({ step: 'c1', form: 'none', boxes: 0 });
    await early.entry.confirm([]);
    expect(early.entry.state).toEqual({ step: 'live' });
  });

  it('a cancelled chooser or a failed open is a refusal, and no marker is written', async () => {
    const t = harness({ choosePort: () => Promise.resolve({ ok: false, message: 'No port chosen.' }) });
    await t.entry.begin();
    await t.entry.confirm([true, true, true, true, true]);
    expect(t.entry.state).toEqual({ step: 'refused', refusal: { kind: 'no-port', message: 'No port chosen.' } });
    expect(t.store.data.has(LIVE_MARKER_KEY)).toBe(false);
    const u = harness({ open: () => Promise.resolve({ ok: false, message: 'busy' }) });
    await u.entry.begin();
    await u.entry.confirm([true, true, true, true, true]);
    expect(u.entry.state).toMatchObject({ step: 'refused', refusal: { kind: 'open-failed' } });
    expect(u.calls).not.toContain('onLive');
  });

  it("the chooser's connect/disconnect guard is released on every exit from open: opened, refused, or thrown", async () => {
    for (const outcome of ['ok', 'refused', 'throws'] as const) {
      const order: string[] = [];
      const t = harness({
        choosePort: () => Promise.resolve({ ok: true, port: PORT, confirm: async () => true, release: () => order.push('release') }),
        open: async () => {
          order.push('open');
          if (outcome === 'throws') throw new Error('worker gone');
          return outcome === 'ok' ? { ok: true } : { ok: false, message: 'The granted ports changed. Choose the port again.' };
        },
      });
      await t.entry.begin();
      await t.entry.confirm([true, true, true, true, true]).catch(() => undefined);
      expect(order, outcome).toEqual(['open', 'release']);
      if (outcome === 'refused') expect(t.entry.state).toMatchObject({ step: 'refused', refusal: { kind: 'open-failed' } });
    }
  });
});

describe('LiveEntry: identity loss', () => {
  it('mid-session loss of the identity changes nothing in the machine path: no worker call, stops still allowed, only new G requests refused', async () => {
    const t = harness();
    await t.entry.begin();
    await t.entry.confirm([true, true, true, true, true]);
    const gates = new LiveGates(new AuthGate([provider('bench', () => t.identity)]), () => null);
    t.identity = null;
    const before = [...t.calls];
    for (const a of NEVER_GATED) expect(await gates.check(a), a).toEqual({ allowed: true });
    expect(await gates.check('armOrStart')).toEqual({ allowed: false, reason: 'signed-out' });
    expect(await gates.check('jog')).toEqual({ allowed: false, reason: 'signed-out' });
    expect(t.entry.state).toEqual({ step: 'live' });
    expect(t.calls).toEqual(before);
    expect(t.calls.filter((c) => c.startsWith('open:'))).toHaveLength(1);
  });
});

it('a second signed-out Connect attempt never opens the port chooser', async () => {
  const t = harness();
  t.identity = null;
  await t.entry.begin();
  await t.entry.begin();
  expect(t.calls).not.toContain('choosePort');
  expect(t.entry.state).toMatchObject({ step: 'refused', refusal: { kind: 'signed-out' } });
});
