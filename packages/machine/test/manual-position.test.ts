import { expect, it } from 'vitest';
import { connected } from './motionHarness.ts';
import { ready } from './probeDriver.ts';
import { START } from './probeHarness.ts';

it.each(['step', 'clearance'] as const)('refuses a stale %s even when the link is live', kind => {
  const d = connected();
  d.at += d.state.link.silenceMs;
  d.line('{"sr":{"stat":3,"mpox":2}}');
  const sent = d.state.sent.lines;
  expect(d.intent(kind === 'step'
    ? { intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 100 }
    : { intent: 'goToZero', axes: ['x'], safeZ: 0 })).toMatchObject({ allowed: false, reason: 'No status from the machine.' });
  expect(d.state.sent.lines).toBe(sent);
  expect(d.state.motion).toBeNull();
});

it('a fresh plate input does not confirm a stale position', async () => {
  const r = await ready();
  r.s = { ...r.s, live: { ...r.s.live, xyzAt: r.at - r.s.link.silenceMs } };
  expect(r.intent(START).fx.find(e => e.kind === 'decision')).toMatchObject({ decision: { allowed: false, reason: 'No status from the machine.' } });
  expect(r.s.probeZ.step).toBe('ready');
});
