import { expect, it } from 'vitest';
import { enSim } from './helpers.ts';

it.each([16, 80])('a second segment after %d ms cannot change a running segment’s planned exit', delay => {
  const sim = enSim();
  sim.host.sendLine('G91 G1 X2.5 F300');
  sim.clock.advance(delay);
  sim.host.sendLine('G91 G1 X2.5 F300');
  sim.clock.advance(650);
  expect(sim.device.snapshot().position[0]).toBeGreaterThan(2.5);
  const stop = sim.endpoint.transcript.entries().some(e => e.kind === 'device' && e.note === 'zero exit before queued move');
  expect(stop).toBe(delay > 50);
});
