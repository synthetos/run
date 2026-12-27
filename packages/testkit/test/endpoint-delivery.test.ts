import { expect, it } from 'vitest';
import { enSim } from './helpers.ts';

it.each([0, 5, 10])('keeps timed host bytes ordered with %i ms extra latency', extraMs => {
  const sim = enSim({}, { faults: { faults: [
    { kind: 'xoffBurst', atMs: 5, holdMs: 4 },
    { kind: 'latency', direction: 'toHost', fromMs: 4, toMs: 6, extraMs },
    { kind: 'duplicate', direction: 'toHost', select: { at: [1] } },
  ] } });
  const chunks: [number, number[]][] = [];
  sim.endpoint.onHostData(chunk => chunks.push([sim.clock.now(), [...chunk]]));
  sim.clock.advance(30);
  expect(chunks).toMatchSnapshot();
});
