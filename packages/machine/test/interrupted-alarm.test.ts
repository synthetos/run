import { ready, withJob } from './jobLayerHarness.ts';
import { checkWrite } from '../src/index.ts';
import { expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import type { ApprovedBuilds } from '@synthetos/protocol';
import { Driver, EN_ANSWERS } from './sessionDriver.ts';

const EN_APPROVED: ApprovedBuilds = {
  environment: 'staging',
  builds: [{ channel: 'bench', dialect: 'tinyg-en', fb: 450.01, fbs: null, commit: 'e'.repeat(40), note: 'test' }],
};

const OK = '{"r":{},"f":[3,0,10]}';
const num = (token: string, v: number): string => `{"r":{"${token}":${v}},"f":[3,0,10]}`;
const BASE: Record<string, string> = { ...EN_ANSWERS, gc: OK, clear: '{"r":{"clear":null},"f":[3,0,10]}' };

function idle(patch: Record<string, string> = {}, options: { readonly unknown?: boolean } = {}): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  if (options.unknown === true) d.state = { ...d.state, unknownOnNextConnect: true };
  d.open();
  d.answer({ ...BASE, ...patch });
  d.intent({ intent: 'read', tokens: ['x'] });
  d.answer({ ...BASE, x: '{"r":{"x":{"am":1,"sn":0,"sx":1,"sv":500,"tn":0,"tm":100,"lb":2}},"f":[3,0,10]}', ...patch });
  return d;
}
it.each(['CONNECTED_UNKNOWN', 'IDLE_HOMED', 'IDLE_UNHOMED'] as const)('an alarm while homing from %s quarantines the search even after the board returns to rest', base => {
  const d = idle({}, { unknown: base === 'CONNECTED_UNKNOWN' });
  if (base === 'IDLE_HOMED') {
    d.state = { ...d.state, base, live: { ...d.state.live, home: 1 },
      values: { ...d.state.values, hom: { at: 1, status: 0, value: { x: 1 } } },
      notices: { ...d.state.notices, homedAxes: ['x'], position: { by: 'homing', at: 1 } } };
  }
  expect(d.state.base).toBe(base);
  expect(d.intent({ intent: 'home', axes: ['x'] })).toEqual({ allowed: true });
  d.written(); d.line(OK);
  d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
  d.line('{"sr":{"stat":2,"vel":0,"mpox":100}}');
  expect(d.state.base).toBe('ALARM');
  expect(d.state.overlays).toContain('UNKNOWN');
  expect(d.state.live.interruptedHome).toEqual(['x']);
  expect(d.state.notices.homedAxes).not.toContain('x');
  expect(d.state.notices.position).toBeUndefined();
  d.line('{"sr":{"stat":3,"hold":0,"mpox":100,"home":1}}');
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  expect(d.intent({ intent: 'positionVerify' }).allowed).toBe(false);
  expect(d.intent({ intent: 'jog', axes: { x: -1 }, distanceMm: 1, feed: 100 }).allowed).toBe(false);
});

it('allows an explicit Clear for an alarm that interrupted Home without accepting its endpoint', async () => {
  const d = idle();
  expect(d.intent({ intent: 'home', axes: ['x'] }).allowed).toBe(true);
  d.written(); d.line(OK);
  d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
  d.line('{"sr":{"stat":2,"vel":0,"mpox":100}}');
  expect(d.state.base).toBe('ALARM');
  expect(d.state.overlays).toEqual(['UNKNOWN']);
  expect(d.intent({ intent: 'clearAlarm' })).toEqual({ allowed: true });
  const line = new TextEncoder().encode('{"clear":null}\n');
  const issued = d.state;
  expect(checkWrite(issued, issued, PHASE_2_RELEASE, line, 'motion', 'clearAlarm')).toBeUndefined();
  const loaded = { ...issued, job: (await ready()).job };
  expect(checkWrite(loaded, issued, PHASE_2_RELEASE, line, 'motion', 'clearAlarm')).toBeUndefined();
  for (const state of [
    withJob(loaded, { phase: 'running' }),
    withJob(loaded, { phase: 'failed', stopping: true }),
    withJob(loaded, { phase: 'failed', faultStopAt: 100 }),
    { ...issued, live: { ...issued.live, machineClass: 'shutdown' as const } },
    { ...issued, live: { ...issued.live, interruptedHome: [] } },
    { ...issued, overlays: [] },
    { ...issued, overlays: ['UNKNOWN', 'STALE'] as const },
  ]) expect(checkWrite(state, issued, PHASE_2_RELEASE, line, 'motion', 'clearAlarm')?.kind).toBe('denied');
  expect(d.intent({ intent: 'clearAlarm' }).allowed).toBe(false);
  const reads = d.answer({ ...BASE, stat: num('stat', 3), home: num('home', 1) });
  expect(reads).toContain('clear');
  expect(d.state.base).toBe('CONNECTED_UNKNOWN');
  expect(d.state.live.interruptedHome).toEqual(['x']);
  expect(d.state.notices.position).toBeUndefined();
  expect(d.intent({ intent: 'positionVerify' }).allowed).toBe(false);
});

it.each([false, true])('an unrelated alarm at connect cannot be cleared under UNKNOWN (saved search %s)', saved => {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.state = { ...d.state, unknownOnNextConnect: true };
  d.open(null, saved ? new Map([['EN-1', ['x']]]) : new Map());
  d.answer({ ...BASE, stat: num('stat', 2) });
  expect(d.state.overlays).toContain('UNKNOWN');
  expect(d.intent({ intent: 'clearAlarm' }).allowed).toBe(false);
});

it.each(['rejected', 'occupied', 'holding'])('Clear after Home requires a successful answer and verified rest (%s)', cause => {
  const d = idle();
  expect(d.intent({ intent: 'home', axes: ['x'] }).allowed).toBe(true);
  d.written(); d.line(OK);
  d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
  d.line('{"sr":{"stat":2,"vel":0}}');
  expect(d.intent({ intent: 'clearAlarm' })).toEqual({ allowed: true });
  d.answer({ ...BASE, clear: cause === 'rejected' ? '{"r":{},"f":[3,100,10]}' : BASE['clear']!,
    qr: num('qr', cause === 'occupied' ? 31 : 32), hold: num('hold', cause === 'holding' ? 4 : 0) });
  expect(d.state.base).toBe('ALARM');
  expect(d.state.overlays).toContain('UNKNOWN');
  expect(d.state.live.interruptedHome).toEqual(['x']);
});

it('keeps the search quarantined and refuses Clear on a shutdown', () => {
  const d = idle();
  expect(d.intent({ intent: 'home', axes: ['x'] }).allowed).toBe(true);
  d.written(); d.line(OK);
  d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
  d.line('{"sr":{"stat":12,"vel":0}}');
  expect(d.state.base).toBe('ALARM');
  expect(d.state.live.interruptedHome).toEqual(['x']);
  expect(d.state.live.homeAlarm).toBeUndefined();
  expect(d.intent({ intent: 'clearAlarm' }).allowed).toBe(false);
});

it.each(['clear', 'stat'])('fails Clear after interrupted Home when %s times out without retrying or trusting a late reply', token => {
  const d = idle();
  expect(d.intent({ intent: 'home', axes: ['x'] }).allowed).toBe(true);
  d.written(); d.line(OK);
  d.answer({ ...BASE, stat: num('stat', 9), vel: num('vel', 5), qr: num('qr', 31) });
  d.line('{"sr":{"stat":2,"vel":0}}');
  expect(d.intent({ intent: 'clearAlarm' })).toEqual({ allowed: true });
  // The last search poll may still be ahead of Clear. A timeout discards the queue.
  d.answer({ ...BASE, stat: num('stat', 2) }, next => next === token);
  expect(d.writing).toBe(token);
  d.written();
  expect(d.state.live.homeAlarm).toBe('clearing');
  d.at += 2001;
  d.fire('answer');
  expect(d.state.live.homeAlarm).toBe('failed');
  expect(d.state.base).toBe('ALARM');
  expect(d.state.overlays).toContain('STALE');
  d.line(BASE[token]!);
  d.line('{"sr":{"stat":3,"hold":0,"vel":0}}');
  expect(d.state.live.homeAlarm).toBe('failed');
  expect(d.state.base).toBe('ALARM');
  expect(d.state.overlays).toContain('UNKNOWN');
  expect(d.state.live.interruptedHome).toEqual(['x']);
  expect(d.state.notices.position).toBeUndefined();
  d.answer(BASE);
  expect(d.effects.filter(e => e.kind === 'writeLine' && e.token === 'clear')).toHaveLength(token === 'clear' ? 1 : 0);
  expect(d.intent({ intent: 'clearAlarm' }).allowed).toBe(false);
});
