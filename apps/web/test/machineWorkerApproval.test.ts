import { describe, expect, it, vi } from 'vitest';
import { MachineWorkerHost } from '../src/machine-worker/host.ts';
import { parseRequest } from '../src/machine-worker/rpc.ts';
import { approvalEnvironment, approvedBuildsFor } from '../src/machine-worker/approval.ts';
import { releaseFor } from '../src/machine-worker/motionFlag.ts';
import { type Release } from '@synthetos/safety';
import { classifyWith, BoardTransport, EN, source, settle, DESKTOP_NAVIGATOR, COMMITTED_MANIFEST, BENCH_ORIGIN, STAGING_ORIGIN, PRODUCTION_ORIGIN, VALID_NOW } from './machineWorkerFixtures.ts';
import { TestClock } from './machineWorkerClock.ts';

vi.stubGlobal('navigator', DESKTOP_NAVIGATOR);

// ---------------------------------------------------------------- P1-03: the signed approved-builds manifest in the worker

/** A host whose worker verifies `file` for `origin` at `VALID_NOW`, against the release keys. */
function approvingHost(t: BoardTransport, file: unknown, origin: string, release?: Release): MachineWorkerHost {
  return new MachineWorkerHost(
    source('fake', () => t),
    new TestClock(),
    undefined,
    {
      file,
      origin,
      verify: (f, o) => approvedBuildsFor(f, { origin: o, now: VALID_NOW }),
    },
    release,
  );
}

describe('the worker uses reviewed supported builds, not supplied release approvals', () => {
  it('classifies supported versions on recognized origins and refuses unknown origins', async () => {
    for (const origin of [BENCH_ORIGIN, STAGING_ORIGIN, PRODUCTION_ORIGIN]) {
      const t = new BoardTransport();
      expect((await classifyWith(t, approvingHost(t, null, origin))).mode).toBe('full');
    }
    const t = new BoardTransport();
    expect((await classifyWith(t, approvingHost(t, { builds: [999] }, 'https://unknown.invalid'))).mode).toBe('readOnly');
    expect(approvalEnvironment('http://run.synthetos.com')).toBeNull();
  });
  it('does not approve an unknown future build even if supplied metadata claims it', async () => {
    const t = new BoardTransport(undefined, { ...EN, fb: '{"r":{"fb":450.08},"f":[3,0,10]}' });
    expect((await classifyWith(t, approvingHost(t, { builds: [450.08] }, BENCH_ORIGIN))).mode).toBe('readOnly');
  });
  it('stock 449: no manifest can lift stock edge-0.97 out of READ_ONLY', async () => {
    const stock: Record<string, string> = {
      ...EN,
      fb: '{"r":{"fb":449.01},"f":[3,0,10]}',
      fbs: '{"r":{},"f":[3,100,10]}',
      spep: '{"r":{},"f":[3,100,10]}',
      prbp: '{"r":{},"f":[3,100,10]}',
      fstk: '{"r":{},"f":[3,100,10]}',
      os: '{"r":{},"f":[3,100,10]}',
      spph: '{"r":{},"f":[3,100,10]}',
    };
    const t = new BoardTransport(undefined, stock);
    expect(await classifyWith(t, approvingHost(t, COMMITTED_MANIFEST, BENCH_ORIGIN))).toEqual({ mode: 'readOnly', reason: 'stock-449', dialectId: 'tinyg-449-stock' });
  });

  it('cannot replace approval after connection', async () => {
    const t = new BoardTransport();
    const host = approvingHost(t, null, BENCH_ORIGIN);
    await classifyWith(t, host);
    expect(host.session.useApprovedBuilds({ environment: 'staging', builds: [] })).toBe(false);
  });
});

// ---------------------------------------------------------------- settings writes through the worker (amendment 2026-11-02)

const initialGuard = { boardId: 'EN-1', epoch: 1, fb: 450.02, fbs: null, writeId: 0, expected: { xvm: 16000 } };

it('binds an unidentified device to this connection for forward and reverse writes', async () => {
  const t = new BoardTransport(undefined, { ...EN, id: '{"r":{"id":""},"f":[3,0,10]}', home: '{"r":{"home":0},"f":[3,0,10]}' });
  const host = approvingHost(t, COMMITTED_MANIFEST, BENCH_ORIGIN, releaseFor(BENCH_ORIGIN));
  await classifyWith(t, host);
  await host.handle({ v: 3, kind: 'read', tokens: ['xvm'] });
  await settle();
  const write = { v: 3, kind: 'settingWrite', key: 'xvm', value: 1234 };
  const guard = { ...initialGuard, boardId: 'no-id@1' };
  const before = [...t.writes];
  for (const stale of [initialGuard, { ...guard, boardId: 'no-id@0', epoch: 0 }]) {
    expect(await host.handle({ ...write, guard: stale })).toMatchObject({ ok: false });
  }
  expect(t.writes).toEqual(before);
  expect(await host.handle({ ...write, guard })).toMatchObject({ ok: true });
  await settle();
  expect(await host.handle({ ...write, value: 16000, guard: { ...guard, writeId: 1, expected: { xvm: 1234 } } })).toMatchObject({ ok: true });
  await settle();
  expect(t.writes.filter(line => /^\{"xvm":\d/.test(line))).toEqual(['{"xvm":1234}\n', '{"xvm":16000}\n']);
});

describe('settingWrite: the phase switch and the worker request', () => {
  it('refuses an unbound write before even the gate reads', async () => {
    const t = new BoardTransport(undefined, { ...EN, home: '{"r":{"home":0},"f":[3,0,10]}' });
    const host = approvingHost(t, COMMITTED_MANIFEST, BENCH_ORIGIN, releaseFor(BENCH_ORIGIN));
    await classifyWith(t, host);
    const before = [...t.writes];
    const result = await host.handle({ v: 3, kind: 'settingWrite', key: 'xvm', value: 1234 });
    await settle();
    expect(t.writes).toEqual(before);
    expect(result.ok).toBe(false);
  });

  it('parses exactly { v, kind: settingWrite, key, value, guard } with a short key and a finite number', () => {
    expect(parseRequest({ v: 3, kind: 'settingWrite', key: 'xvm', value: 1234, guard: initialGuard })).toEqual({ v: 3, kind: 'settingWrite', key: 'xvm', value: 1234, guard: initialGuard });
    for (const bad of [
      { v: 3, kind: 'settingWrite', key: 'xvm' },
      { v: 3, kind: 'settingWrite', key: '', value: 1 },
      { v: 3, kind: 'settingWrite', key: 'x'.repeat(17), value: 1 },
      { v: 3, kind: 'settingWrite', key: 'xvm', value: '1234' },
      { v: 3, kind: 'settingWrite', key: 'xvm', value: Number.NaN },
      { v: 3, kind: 'settingWrite', key: 'xvm', value: 1, extra: 1 },
    ]) expect(parseRequest({ ...bad, guard: initialGuard })).toBeNull();
  });

  it('the worker enables settings on production, staging and loopback; unknown origins stay read-only', () => {
    const at = (origin: string | null) => new MachineWorkerHost(source('fake', () => new BoardTransport()), new TestClock(), undefined, origin === null ? null : { file: COMMITTED_MANIFEST, origin }, origin === null ? undefined : releaseFor(origin));
    expect(at(BENCH_ORIGIN).release.settings).toBe(true);
    expect(at(STAGING_ORIGIN).release.settings).toBe(true);
    expect(at(PRODUCTION_ORIGIN).release.settings).toBe(true);
    expect(at('https://run-abc.workers.dev').release.settings).toBeUndefined();
    expect(at(null).release.settings).toBeUndefined();
  });

  it('unknown origin: a settings write is denied with "Not available in this release" and nothing is written', async () => {
    const t = new BoardTransport();
    const host = approvingHost(t, COMMITTED_MANIFEST, 'https://unknown.example', releaseFor('https://unknown.example'));
    await classifyWith(t, host);
    await host.handle({ v: 3, kind: "read", tokens: ["xvm"] });
    await settle();
    expect(await host.handle({ v: 3, kind: 'settingWrite', key: 'xvm', value: 1234, guard: initialGuard })).toMatchObject({ ok: false, code: 'denied', message: 'Not available in this release.' });
    expect(t.writes.some((w) => w.includes('1234'))).toBe(false);
  });

  it.each([BENCH_ORIGIN, PRODUCTION_ORIGIN])('%s: an approved idle board verifies settings writes', async origin => {
    // The bench release is Phase 2 with settings writes, so READING also reads `home` (the board then rests in IDLE_UNHOMED).
    const t = new BoardTransport(undefined, { ...EN, home: '{"r":{"home":0},"f":[3,0,10]}' });
    const host = approvingHost(t, COMMITTED_MANIFEST, origin, releaseFor(origin));
    await classifyWith(t, host);
    await host.handle({ v: 3, kind: 'read', tokens: ['xvm'] });
    await settle();
    expect(await host.handle({ v: 3, kind: 'settingWrite', key: 'xvm', value: 1234, guard: initialGuard })).toEqual({ v: 3, ok: true, kind: 'settingWrite', id: 1 });
    await settle();
    expect(host.session.snapshot.settingWrite).toMatchObject({ id: 1, key: 'xvm', outcome: 'verified' });
    const after = t.writes.slice(t.writes.indexOf('{"stat":null}\n', t.writes.length - 8));
    expect(after).toEqual(['{"stat":null}\n', '{"hold":null}\n', '{"vel":null}\n', '{"qr":null}\n', '{"unit":null}\n', '{"xvm":1234}\n', '{"xvm":null}\n']);
    const { epoch, identity } = host.session.snapshot;
    const guard = { epoch, writeId: 1, boardId: identity?.id, fb: identity?.fb, fbs: identity?.fbs ?? null, expected: { xvm: 1234 } };
    const revert = { v: 3, kind: 'settingWrite', key: 'xvm', value: 800 };
    const count = t.writes.length;
    for (const stale of [{ writeId: 0 }, { boardId: 'OTHER' }, { boardId: 'no-id@1' }, { epoch: epoch + 1 }, { fb: 999 }, { expected: { xvm: 800 } }, { expected: { xvm: 1234, xfr: 777 } }]) {
      expect(await host.handle({ ...revert, guard: { ...guard, ...stale } })).toMatchObject({ ok: false, code: 'denied' });
    }
    expect(t.writes).toHaveLength(count);
    expect(await host.handle({ ...revert, guard })).toMatchObject({ ok: true });
    await settle();
    // An unapproved board (READ_ONLY) on the bench is not written.
    const ro = new BoardTransport(undefined, { ...EN, fb: '{"r":{"fb":450.08},"f":[3,0,10]}' });
    const roHost = approvingHost(ro, COMMITTED_MANIFEST, BENCH_ORIGIN, releaseFor(BENCH_ORIGIN));
    await classifyWith(ro, roHost);
    expect(await roHost.handle({ v: 3, kind: 'settingWrite', key: 'xvm', value: 1234, guard: initialGuard })).toMatchObject({ ok: false, code: 'denied' });
  });
});

it('caps setting guards at 64 board characters and 32 expected settings', () => {
  const parse = (size: number, count: number) => {
    const expected = Object.fromEntries(Array.from({ length: count }, (_, i) => ['k' + i, i]));
    return parseRequest({ v: 3, kind: 'settingWrite', key: 'k0', value: 1, guard: { ...initialGuard, boardId: 'b'.repeat(size), expected } });
  };
  expect(parse(64, 32)).not.toBeNull();
  expect(parse(65, 32)).toBeNull();
  expect(parse(64, 33)).toBeNull();
});
