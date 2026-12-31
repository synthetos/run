/** SAFETY §4.5b: a press never waits behind the connection's own reads. It moves at once, or it is refused. */
import { settingsReadGroups } from '@synthetos/schema';
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { connectionReads } from '../src/session/connectionReads.ts';
import { reduceWorkspace } from '../src/session/loadCompletion.ts';
import { JOBS_RELEASE_NO_FI, runUntil, writes } from './jobHarness.ts';
import { tx } from './jobLayerHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, START, passTouch, probeHarness } from './probeHarness.ts';
import { refreshPosition } from './refreshPosition.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const fb = 450.07;
const manifest = { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map((b) => ({ ...b, fb })) };
const eeprom = { __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60, aam: 3 };
const SETTING_UP = { allowed: false, reason: 'The connection is still being set up.', remedy: 'Wait a moment.' };
const WAIT = { allowed: false, reason: 'Wait a moment.', remedy: '' };

const step = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;
const hold = { ...step, distanceMm: null, owner: 'workspace', holdId: 'h' } as const;
const presses: [string, SessionIntent][] = [
  ['Home', { intent: 'home', axes: ['x', 'y', 'z'] }],
  ['step jog', step],
  ['hold jog', hold],
  ['Set zero', { intent: 'setWorkZero', axes: ['x', 'y', 'z'] }],
  ['Go to zero', { intent: 'goToZero', axes: ['x', 'y'], safeZ: 0 }],
  ['Set machine position', { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }],
  ['temporary offset', { intent: 'tempOffset', axes: ['x'] }],
  ['Clear temporary offset', { intent: 'tempOffset', clear: true }],
  ['G55', { intent: 'selectCoordSystem', system: 2 }],
  ['Spindle on', { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 8000 }],
  ['Flood on', { intent: 'spindleOn', output: 'flood' }],
  ['Mist on', { intent: 'spindleOn', output: 'mist' }],
  ['typed move', { intent: 'typedMove', line: 'G1 X1 F100' }],
];
const stops: [string, SessionIntent][] = [
  ['Pause', { intent: 'feedhold' }],
  ['Stop job', { intent: 'stopJob' }],
  ['all outputs off', { intent: 'spindleOffNow' }],
  ['Spindle off', { intent: 'spindleOffNow', outputs: 'spindle' }],
  ['coolant off', { intent: 'spindleOffNow', outputs: 'coolant' }],
];

const moves = (lines: readonly string[]) => lines.filter((w) => /G28|G10|G53|G1 |G21|G38|G5[4-9]|G92|M[3478]/.test(w));
const idle = (h: Harness) => h.session.state.base.startsWith('IDLE_');
const settings = () => settingsReadGroups('tinyg-en').map((g) => g.token);

async function connect(unknown = false): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 0, build: { ...BUILD_450_02, fb }, eeprom }, session: { manifest, release: JOBS_RELEASE_NO_FI } });
  void h.session.connect(PORT, { unknown });
  return h;
}

/** Connected, with everything read that the page reads. */
async function atRest(unknown = false): Promise<Harness> {
  const h = await connect(unknown);
  await runUntil(h, () => idle(h) || h.session.state.base === 'CONNECTED_UNKNOWN', 5000, 1);
  await h.run(100);
  h.session.read(settings());
  await h.run(3000);
  return h;
}

it.each(presses)('%s is refused at every moment of the reads of a new connection, and never sent later', async (_, press) => {
  const h = await connect();
  expect(await runUntil(h, () => idle(h), 5000, 1)).toBe(true);
  const from = writes(h).length;
  let asked = false;
  let refused = 0;
  for (let i = 0; h.session.state.reports.phase !== 'done'; i += 1) {
    if (i === 50) asked = h.session.read(settings()).allowed;
    expect(h.session.request(press)).toMatchObject(SETTING_UP);
    refused += 1;
    await h.run(1);
  }
  expect(asked).toBe(true);
  expect(refused).toBeGreaterThan(300);
  expect(h.session.state.motion).toBeNull();
  await h.run(3000);
  expect(moves(writes(h).slice(from))).toEqual([]);
});

it.each(presses)('%s is refused while settings are read again, and never sent later', async (_, press) => {
  const h = await atRest();
  const from = writes(h).length;
  expect(h.session.read(settings())).toEqual({ allowed: true });
  expect(h.session.snapshot.connectionReads).toBe('read');
  expect(h.session.request(press)).toMatchObject(WAIT);
  await h.run(3000);
  expect(h.session.snapshot.connectionReads).toBeNull();
  expect(moves(writes(h).slice(from))).toEqual([]);
});

it('a read the person asks for is not called the setup of the connection', async () => {
  const h = await atRest();
  expect(h.session.read(['xvm', 'yvm'])).toEqual({ allowed: true });
  expect(h.session.snapshot.connectionReads).toBe('read');
  expect(h.session.request(step)).toMatchObject(WAIT);
  await h.run(500);
  expect(h.session.snapshot.connectionReads).toBeNull();
  // Without a known board there are no settings groups, and a queued read still holds a press back.
  expect(connectionReads({ ...h.session.state, classification: null, values: {}, queue: [{ token: 'x', purpose: 'request' }] })).toBe('read');
});

it('Start probe is refused while settings are read, and never sent later', async () => {
  const h = await probeHarness();
  await passTouch(h);
  await refreshPosition(h);
  const from = writes(h).length;
  h.session.read(settings());
  expect(h.session.request(START)).toMatchObject(SETTING_UP);
  await h.run(3000);
  expect(moves(writes(h).slice(from))).toEqual([]);
  expect(h.session.snapshot.probeZ.step).toBe('ready');
  expect(h.session.request(START)).toEqual({ allowed: true });
});

// A typed move first reads its own travel limits and position (H91), so it is not in this list.
it.each(presses.slice(0, -1))('%s at rest sends its first line within 100 ms', async (_, press) => {
  const h = await atRest();
  await refreshPosition(h);
  const from = writes(h).length;
  expect(h.session.request(press)).toEqual({ allowed: true });
  await h.run(100);
  expect(moves(writes(h).slice(from)).length).toBeGreaterThan(0);
});

it('the one position read does not refuse a press', async () => {
  const h = await atRest();
  await refreshPosition(h);
  h.session.read(['mpo']);
  expect(h.session.snapshot.connectionReads).toBeNull();
  expect(h.session.request(step)).toEqual({ allowed: true });
});

it('a hold in progress is still renewed and still stops while settings are read', async () => {
  const h = await atRest();
  await refreshPosition(h);
  expect(h.session.request(hold)).toEqual({ allowed: true });
  await h.run(200);
  h.session.read(settings());
  expect(h.session.request({ intent: 'jog', renew: true, owner: 'workspace', holdId: 'h' })).toEqual({ allowed: true });
  expect(h.session.request({ intent: 'feedhold', release: true })).toEqual({ allowed: true });
  await h.run(3000);
  expect(h.session.state.motion).toBeNull();
});

/** What the session would answer now, without pressing it: the reads go on undisturbed to the next moment. */
function answer(h: Harness, request: SessionIntent) {
  const { effects } = reduceWorkspace(tx(h.session.state).t.config, h.session.state, { type: 'intent', request, at: h.clock.now() });
  return effects.find((e) => e.kind === 'decision')?.decision;
}

it.each(stops)('%s is free at every moment of the reads, at connect and later', async (_, stop) => {
  const h = await connect();
  await runUntil(h, () => idle(h), 5000, 1);
  let moments = 0;
  const throughout = async () => {
    for (; h.session.snapshot.connectionReads !== null; moments += 1) {
      expect(answer(h, stop)).toEqual({ allowed: true });
      expect(answer(h, step)).toMatchObject({ allowed: false });
      await h.run(1);
    }
  };
  h.session.read(settings());
  await throughout();
  expect(moments).toBeGreaterThan(300);
  h.session.read(settings());
  await throughout();
  h.session.read(settings());
  expect(h.session.request(stop)).toEqual({ allowed: true });
});

it.each(presses.filter(([name]) => name === 'Home' || name === 'Set machine position'))('%s stays the way out of an untrusted position', async (_, press) => {
  const h = await atRest(true);
  expect(h.session.state.overlays).toEqual(['UNKNOWN']);
  expect(h.session.snapshot.connectionReads).toBeNull();
  expect(h.session.request(press)).toEqual({ allowed: true });
});
