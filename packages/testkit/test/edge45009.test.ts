import { expect, it } from 'vitest';
import { enSim } from './helpers.ts';

function restart(fb: number) {
  const sim = enSim({ build: { fb, fv: 0.97, hv: 8, layout: 10003 } });
  sim.host.sendLine('G21 G90 G1 X20 F300');
  sim.host.sendLine('G1 X30');
  sim.clock.advance(300);
  sim.host.send('!');
  sim.clock.advance(300);
  expect(sim.device.snapshot().velocity).toBe(0);
  sim.host.send('%');
  sim.clock.advance(100);
  sim.host.sendLine('G1 X5 F300');
  for (let i = 0; i < 100; i++) {
    sim.clock.advance(1);
    if (sim.device.snapshot().velocity > 0) break;
  }
  const entry = sim.device.snapshot().velocity;
  sim.clock.advance(10);
  const next = sim.device.snapshot().velocity;
  let duration = 10;
  while (sim.device.snapshot().velocity > 0 && duration < 2000) {
    sim.clock.advance(1);
    duration++;
  }
  return { entry, next, duration, end: sim.device.snapshot() };
}

it('N119 starts the first move after a moving hold and flush from rest on 450.09', () => {
  const old = restart(450.08), current = restart(450.09);
  expect(old.entry).toBe(300);
  expect(current.entry).toBeGreaterThan(0);
  expect(current.entry).toBeLessThan(current.next);
  expect(current.next).toBeLessThanOrEqual(300);
  expect(current.duration).toBeGreaterThan(old.duration);
  expect(current.end.position).toEqual(old.end.position);
  expect(current.end.velocity).toBe(0);
});

it('can hold during the ramp after a dwell without jumping to cruise speed', () => {
  const sim = enSim({ build: { fb: 450.09, fv: 0.97, hv: 8, layout: 10003 } });
  sim.host.sendLine('G4 P0.2');
  sim.host.sendLine('G1 X10 F300');
  for (let i = 0; i < 500 && sim.device.snapshot().velocity === 0; i++) sim.clock.advance(1);
  sim.clock.advance(25);
  const first = sim.device.snapshot();
  expect(first.velocity).toBeGreaterThan(0);
  expect(first.velocity).toBeLessThan(300);
  sim.host.send('!');
  sim.clock.advance(20);
  const slowing = sim.device.snapshot();
  expect(slowing.velocity).toBeLessThan(first.velocity);
  expect(slowing.position[0]).toBeGreaterThan(first.position[0]);
  sim.clock.advance(150);
  expect(sim.device.snapshot().velocity).toBe(0);
  sim.host.send('~');
  sim.clock.advance(3000);
  expect(sim.device.snapshot().position[0]).toBeCloseTo(10);
});
