import { BASE_STATES, OVERLAYS } from '@synthetos/safety';
import { expect, it } from 'vitest';
import { reduceWorkspace } from '../src/session/loadCompletion.ts';
import { ready, tx } from './jobLayerHarness.ts';

it('unloads only a null payload without moving the machine, including on lost or unclassified connections', async () => {
  const loaded = await ready();
  const { t } = tx(loaded);
  const active = ['PREAMBLE', 'RUNNING', 'HOLD_REQUESTED', 'HELD', 'BARRIER_DRAINING', 'PROGRAM_PAUSED', 'END_HOLDBACK', 'STOPPING_JOB'];
  for (const base of BASE_STATES) for (const overlays of [[], ...OVERLAYS.map(o => [o]), [...OVERLAYS]]) {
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
