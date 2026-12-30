import { jobHarness, writes } from "./jobHarness.ts";
import { SESSION_BASES } from '../src/index.ts';
import { allowed, BASE_STATES, OVERLAYS } from '@synthetos/safety';
import { expect, it } from 'vitest';
import { reduceWorkspace } from '../src/session/loadCompletion.ts';
import { ready, tx } from './jobLayerHarness.ts';

it('unloads only a null payload without moving the machine, including on lost or unclassified connections', async () => {
  const loaded = await ready();
  const { t } = tx(loaded);
  const active = ['PREAMBLE', 'RUNNING', 'HOLD_REQUESTED', 'HELD', 'BARRIER_DRAINING', 'PROGRAM_PAUSED', 'END_HOLDBACK', 'STOPPING_JOB'];
  const combinations = [[], ...OVERLAYS.map(o => [o]), [...OVERLAYS]];
  // The matrix includes states such as INTERLOCK that the session cannot enter.
  for (const base of BASE_STATES) for (const overlays of combinations) {
    const snapshot = { base, overlays, classified: false, enqCapable: false };
    expect(allowed(snapshot, 'unloadJob', t.config.release).allowed, base).toBe(!active.includes(base));
  }
  for (const base of SESSION_BASES) for (const overlays of combinations) {
    const before = { ...loaded, base, overlays, classification: null };
    const { state, effects } = reduceWorkspace(t.config, before, { type: 'intent', request: { intent: 'loadJob', job: null }, at: 1 });
    const permitted = !active.includes(base);
    expect(effects.find(e => e.kind === 'decision'), base).toMatchObject({ decision: { allowed: permitted } });
    expect(state.job).toBe(permitted ? null : before.job);
    expect(state.base).toBe(base);
    expect(state.overlays).toEqual(overlays);
    expect(effects.filter(e => e.kind.startsWith('write'))).toEqual([]);
    if (overlays.length) {
      const load = reduceWorkspace(t.config, before, { type: 'intent', request: { intent: 'loadJob', job: { name: 'x', text: 'M30', c22: false } }, at: 1 });
      expect(load.state.job).toBe(before.job);
    }
  }
});

it('drops unsent preparation reads on Close and still permits a new load', async () => {
  const h = await jobHarness();
  expect(h.session.loadJob({name:'first.nc', text:'M30'}).allowed).toBe(true);
  await h.run(0); // Let the transport accept the first read, which already owns an answer slot.
  expect(writes(h).at(-1)).toBe('{"x":null}');
  expect(h.session.loadJob(null).allowed).toBe(true);
  const count = writes(h).length;
  await h.run(500);
  expect(writes(h).slice(count)).toEqual([]);
  expect(h.session.loadJob({name:'next.nc', text:'M30'}).allowed).toBe(true);
});

it.each([{faultStopAt: 500, stopping: false}, {faultStopAt: null, stopping: true}])('preserves pending stop work after leaving an active base %o', async flags => {
  const s = await ready();
  const before = { ...s, job: { ...s.job!, phase: 'failed' as const, ...flags } };
  const { state, effects } = reduceWorkspace(tx(s).t.config, before, { type:'intent', request:{intent:'loadJob', job:null}, at:1 });
  expect(effects.find(e => e.kind === 'decision')).toMatchObject({decision:{allowed:false}});
  expect(state.job).toBe(before.job);
});
