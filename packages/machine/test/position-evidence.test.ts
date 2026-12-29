import { expect, it } from 'vitest';
import { temporaryOffsetActive } from '../src/temporaryOffset.ts';
import { PORT } from './simTransport.ts';
import { EN_APPROVED, JOBS_RELEASE, jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';
import { probeHarness, TOUCH } from './probeHarness.ts';
import { harness } from './sessionHarness.ts';

it('never acts on the previous Z after a silent step, even when polls keep the link alive', async () => {
  const h = await probeHarness();
  h.device.setReportSuppression(true);
  // Drop the automatic recovery GET as well as the pushed reports.
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = data => {
    if (new TextDecoder().decode(data).trim() !== '{"mpo":null}') send(data);
  };
  const step = { intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 600 } as const;
  expect(h.session.request(step).allowed).toBe(true);
  await h.run(5000);
  expect(writes(h).join('')).toContain('G1 Z');
  const mark = writes(h).length;
  for (const action of [TOUCH, step, { intent: 'goToZero', axes: ['x'], safeZ: 0 }] as const) {
    expect(h.session.request(action)).toMatchObject({ allowed: false, reason: 'No status from the machine.' });
  }
  await h.run(100);
  expect(writes(h).slice(mark)).toEqual([]);
});

it('a finished job needs a new G92 read when only machine coordinates are available', async () => {
  const h = await jobHarness();
  const mark = await start(h, zigzag(5));
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done')).toBe(true);
  expect(h.session.read(['mpo']).allowed).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.live.pairedAxes?.length === 0, 200, 1)).toBe(true);
  expect(temporaryOffsetActive(h.session.snapshot)).toBeNull();
  await h.run(500);
  expect(writes(h).slice(mark)).toContain('{"g92":null}');
  expect(temporaryOffsetActive(h.session.snapshot)).toBe(false);
});

it('a disconnected session cannot deliver Stop or establish a G92 offset', async () => {
  const h = harness('en');
  expect(temporaryOffsetActive(h.session.snapshot)).toBeNull();
  expect(await h.session.stopWritten()).toBe(false);
  expect(writes(h)).toEqual([]);
});

it('Go to zero and a continuous jog are refused while a step is in flight', async () => {
  const h = await jobHarness();
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 10, feed: 600 }).allowed).toBe(true);
  expect(await runUntil(h, () => writes(h).some(line => line.includes('G1 X')))).toBe(true);
  expect(h.session.request({ intent: 'goToZero', axes: ['x'], safeZ: 0 })).toMatchObject({ allowed: false, reason: 'Another move is still running.' });
  expect(h.session.request({ intent: 'jog', axes: { y: 1 }, distanceMm: null, owner: 'workspace', holdId: 'one', feed: 600 })).toMatchObject({ allowed: false, reason: 'Another move is still running.' });
  await h.run(500);
  expect(writes(h).join('')).not.toMatch(/G53 G0|G1 Y/);
});

it.each(['STALE', 'FAULT', 'LOST'] as const)('%s revokes the last known clearance before another move', async overlay => {
  const h = harness('en', {
    device: { start: 'ready' },
    session: { manifest: EN_APPROVED, release: JOBS_RELEASE },
    faults: { faults: [{ kind: 'latency', direction: 'toHost', fromMs: 3500, toMs: 15_000, extraMs: 14_000 }] },
  });
  void h.session.connect(PORT);
  await h.run(3000);
  expect(h.session.snapshot.live.xyzAt).toBeDefined();
  if (overlay === 'LOST') h.endpoint.disconnect();
  if (overlay === 'FAULT') {
    h.transports.at(-1)!.writeError = new Error('write failed');
    expect(h.session.read(['unit']).allowed).toBe(true);
  }
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes(overlay))).toBe(true);
  expect(h.session.snapshot.live.xyzAt).toBeUndefined();
  const mark = writes(h).length;
  expect(h.session.request({ intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(false);
  await h.run(100);
  expect(writes(h).slice(mark).join('')).not.toContain('G53');
});

it('a scalar reply to the G54 group read cannot verify a zero', async () => {
  const h = harness('en', { device: { start: 'ready' }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  const listen = h.endpoint.onHostData.bind(h.endpoint);
  let reply!: (bytes: Uint8Array) => void;
  h.endpoint.onHostData = listener => {
    reply = listener;
    return listen(listener);
  };
  void h.session.connect(PORT);
  await h.run(3000);
  const mark = writes(h).length;
  const write = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = bytes => {
    if (new TextDecoder().decode(bytes).trim() !== '{"g54":null}') return write(bytes);
    h.clock.setTimeout(() => reply(new TextEncoder().encode('{"r":{"g54":1},"f":[3,0,10]}\n')), 5);
  };
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] }).allowed).toBe(true);
  await h.run(1500);
  expect(writes(h).slice(mark)).toEqual(expect.arrayContaining(['G10 L20 P1 Z0', '{"g54":null}']));
  expect(h.session.snapshot.notices.change).toMatchObject({ kind: 'failed', text: 'Position not verified.' });
  expect(h.session.snapshot.values['g54']).toBeUndefined();
});

it('a streamed job line retires the planning sample and keeps the last displayed coordinates', async () => {
  const h = await jobHarness();
  const mark = await start(h, zigzag(10));
  expect(await runUntil(h, () => writes(h).slice(mark).some(line => line.startsWith('N1 ')), 5000, 1)).toBe(true);
  const { live } = h.session.snapshot;
  expect(live.xyzAt).toBeUndefined();
  expect(live.mpoAt).toBeDefined();
  expect(live.posAt).toBeDefined();
  expect(h.session.request({ intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(false);
});
