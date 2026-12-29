import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { connected, realtimeNames } from './motionHarness.ts';

const hold = { owner: 'workspace', holdId: 'press-1' } as const;
const start = { intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 600, ...hold } as const;

it('only the accepted hold owner and press can renew, without changing release', () => {
  const d = connected();
  expect(d.intent(start).allowed).toBe(true);
  d.at = 100;
  for (const identity of [{}, { ...hold, owner: 'other' }, { ...hold, holdId: 'older' }]) {
    expect(d.intent({ intent: 'jog', renew: true, ...identity } as SessionIntent).allowed).toBe(false);
    expect(d.state.motion?.jog?.renewedAt).toBe(0);
  }
  expect(d.intent({ intent: 'jog', renew: true, ...hold }).allowed).toBe(true);
  expect(d.state.motion?.jog?.renewedAt).toBe(100);
  expect(d.intent({ intent: 'feedhold', release: true }).allowed).toBe(true);
  expect(realtimeNames(d)).toContain('feedhold');
});

it('refuses an unbound hold before any line is sent', () => {
  const d = connected();
  const count = d.effects.length;
  for (const identity of [{ owner: '' }, { holdId: '' }]) {
    expect(d.intent({ ...start, ...identity }).allowed).toBe(false);
  }
  expect(d.effects.slice(count).some(e => e.kind === 'writeLine')).toBe(false);
});
