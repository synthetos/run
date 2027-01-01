import { expect, it } from 'vitest';
import { answers, connected } from './motionHarness.ts';
import { ready } from './probeDriver.ts';
import { START } from './probeHarness.ts';

it.each(['step', 'clearance'] as const)('refuses an unobserved %s even when the link is live', kind => {
  const d = connected();
  const { xyzAt: _lost, ...live } = d.state.live;
  d.state = { ...d.state, live };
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
  const { xyzAt: _lost, ...live } = r.s.live;
  r.s = { ...r.s, live };
  expect(r.intent(START).fx.find(e => e.kind === 'decision')).toMatchObject({ decision: { allowed: false, reason: 'No status from the machine.' } });
  expect(r.s.probeZ.step).toBe('ready');
});

it('keeps the stationary XYZ through idle heartbeats, retires it when motion starts and never revives it on an idle heartbeat', () => {
  const d = connected();
  d.line('{"sr":{"stat":1,"vel":0,"hold":0,"posx":0,"posy":0,"posz":0}}');
  expect(d.state.live.posAt).toBeDefined();
  for (let i = 0; i < 60; i++) {
    d.at += 1000;
    d.line('{"hb":{"stat":1,"hold":0}}');
  }
  // Not 0: all axes at 0 without a move is a restart (position-after-restart.test.ts).
  d.line('{"sr":{"mpox":1}}');
  expect(d.intent({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 100 }).allowed).toBe(true);
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.state.live.posAt).toBe(0);
  d.line('{"hb":{"stat":1,"hold":0}}');
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.state.live.posAt).toBe(0);
});

it('a filtered final X report completes a step without resending Y and Z or asking for mpo', () => {
  const d = connected();
  d.intent({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 100 });
  d.answer(answers(), () => d.state.motion?.phase === 'finish');
  d.line('{"sr":{"stat":1,"vel":0,"mpox":3.5,"posx":2.5}}');
  expect(d.answer(answers())).not.toContain('mpo');
  expect(d.state.motion).toBeNull();
  expect(d.state.live.mpo).toMatchObject({ x: 3.5, y: 0, z: 0 });
  expect(d.state.live.xyzAt).toBeDefined();
});

it('a filtered XY report after a Z jog cannot confirm pre-motion Z', () => {
  const d = connected();
  d.intent({ intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 100 });
  d.answer(answers(), token => token === 'mpo');
  d.line('{"sr":{"stat":1,"vel":0,"mpox":1,"mpoy":2}}');
  expect(d.intent({ intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(false);
  d.line('{"sr":{"mpoz":1}}');
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.answer(answers())).toContain('mpo');
  expect(d.state.live.xyzAt).toBeDefined();
});

it('a final idle status alone cannot confirm intermediate axis values', () => {
  const d = connected();
  d.intent({ intent: 'jog', axes: { x: 1, y: 1 }, distanceMm: 1, feed: 100 });
  d.answer(answers(), token => token === 'mpo');
  d.line('{"sr":{"stat":10,"vel":60,"mpox":3}}');
  d.line('{"sr":{"mpoy":4}}');
  expect(d.state.live.xyzAt).toBeUndefined();
  d.line('{"hb":{"stat":1}}');
  expect(d.state.live.xyzAt).toBeUndefined();
  d.line('{"sr":{"stat":1,"vel":0}}');
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.intent({ intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(false);
});

it('keeps the last paired work and machine sample for display when a jog begins', () => {
  const d = connected();
  d.line('{"sr":{"mpox":4,"mpoy":2,"mpoz":1,"posx":1,"posy":2,"posz":1}}');
  d.intent({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 100 });
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.state.live.pairedAxes).toEqual(['x', 'y', 'z']);
});

it('does not carry an intermediate full position through the end of a clearance move', () => {
  const d = connected();
  expect(d.intent({ intent: 'goToZero', axes: ['x'], safeZ: 1 }).allowed).toBe(true);
  d.answer(answers(), () => d.state.motion?.phase === 'finish');
  expect(d.state.motion?.phase).toBe('finish');
  d.line('{"sr":{"mpox":1,"mpoy":0,"mpoz":1}}');
  d.answer(answers(), token => token === 'mpo');
  expect(d.state.motion).toBeNull();
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.writing).toBe('mpo');
  d.answer(answers());
  expect(d.state.live.xyzAt).toBeDefined();
});

it('a queued jog does not accept a delayed copy of the position at dispatch', () => {
  const d = connected();
  const z = d.state.live.mpo.z;
  d.intent({ intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 100 });
  d.answer(answers(), token => token === 'gc' && d.state.writing?.line?.includes('G1 Z') === true);
  d.line(JSON.stringify({ sr: { stat: 1, vel: 0, mpoz: z } }));
  d.answer(answers(), token => token === 'mpo');
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.intent({ intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(false);
});

it('a damaged endpoint reply releases the one-shot request for a manual retry', () => {
  const d = connected();
  d.intent({ intent: 'goToZero', axes: ['x'], safeZ: 1 });
  d.answer(answers(), token => token === 'mpo');
  expect(d.writing).toBe('mpo');
  d.written();
  d.line('{"r":{"mpo":');
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.state.live.awaitingAxes).toBe('retry');
  expect(d.intent({ intent: 'read', tokens: ['mpo'] }).allowed).toBe(true);
  expect(d.answer(answers())).toContain('mpo');
  expect(d.state.live.xyzAt).toBeDefined();
});

it('a lost travel answer during an X jog retires the old Y and Z baseline too', () => {
  const d = connected();
  expect(d.intent({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 100 }).allowed).toBe(true);
  d.answer(answers(), token => token === 'gc' && d.state.writing?.line?.includes('G1 X') === true);
  d.written();
  d.fire('answer');
  expect(d.state.overlays).toContain('FAULT');
  d.line('{"sr":{"stat":1,"vel":0,"mpox":1}}');
  expect(d.state.live.xyzAt).toBeUndefined();
  expect(d.intent({ intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(false);
});

it('only a fresh complete position retires the warning left by a lost final answer', () => {
  const d = connected();
  const { xyzAt: _old, ...live } = d.state.live;
  d.state = { ...d.state, live: { ...live, positionWarning: 'Position not verified.' } };
  d.line('{"sr":{"stat":1,"vel":0,"mpox":1}}');
  expect(d.state.live.positionWarning).toBe('Position not verified.');
  d.line('{"sr":{"stat":1,"vel":0,"mpox":1,"mpoy":2,"mpoz":3}}');
  expect(d.state.live.xyzAt).toBeDefined();
  expect(d.state.live.positionWarning).toBeUndefined();
});
