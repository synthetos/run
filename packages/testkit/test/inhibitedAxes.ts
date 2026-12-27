import { expect } from 'vitest';
import { send, type AnySim } from './firmwareRig.ts';
import { get } from './helpers.ts';

export function rotaryMotor(make: () => AnySim): void {
  const sim = make();
  expect(send(sim, '{"aam":1}')).toEqual([0]);
  expect(send(sim, 'G90 G21 G0 A10', 60_000)).toEqual([0]);
  expect(sim.device.snapshot().motors[3]).toBeCloseTo(10, 6);
  expect(send(sim, '{"aam":2}')).toEqual([0]);
  // Changing the mode moves nothing by itself.
  expect(sim.device.snapshot().motors[3]).toBeCloseTo(10, 6);
  expect(send(sim, 'G0 X5', 60_000)).toEqual([0]);
  const s = sim.device.snapshot();
  expect(s.position[3]).toBeCloseTo(10, 6);
  expect(s.position[0]).toBeCloseTo(5, 6);
  expect(s.motors[0]).toBeCloseTo(5, 6);
  expect(s.motors[3]).toBe(0);
}

export function linearMotor(make: () => AnySim): void {
  const sim = make();
  expect(send(sim, 'G90 G21 G0 Y20', 60_000)).toEqual([0]);
  expect(send(sim, '{"yam":2}')).toEqual([0]);
  expect(get(sim, 'yam')).toBe(2);
  sim.host.take();
  sim.host.sendLine('G1 X5 F60');
  sim.clock.advance(200);
  const early = sim.device.snapshot();
  expect(early.motionState).toBe('run');
  expect(early.position[0]).toBeLessThan(1);
  expect(early.position[1]).toBeCloseTo(20, 6);
  expect(early.motors[1]).toBe(0); // the whole 20 mm at once, before X has moved 1 mm
  sim.clock.advance(10_000);
  expect(sim.device.snapshot().motors[1]).toBe(0);
}

export function positionWithoutMotor(make: () => AnySim): void {
  const sim = make();
  expect(send(sim, '{"yam":2}')).toEqual([0]);
  expect(send(sim, 'G90 G21 G0 Y10 X1', 60_000)).toEqual([0]);
  const s = sim.device.snapshot();
  expect(s.position[1]).toBeCloseTo(10, 6);
  expect(s.motors[1]).toBe(0);
  expect(s.motors[0]).toBeCloseTo(1, 6);
}

export function reenablingMotor(make: () => AnySim): void {
  const sim = make();
  expect(send(sim, '{"yam":2}')).toEqual([0]);
  expect(send(sim, 'G90 G21 G0 Y10', 60_000)).toEqual([0]);
  expect(send(sim, '{"yam":1}')).toEqual([0]);
  expect(sim.device.snapshot().motors[1]).toBe(0);
  expect(send(sim, 'G0 X1', 60_000)).toEqual([0]);
  expect(sim.device.snapshot().motors[1]).toBeCloseTo(10, 6);
}

export function disablingInhibitedAxis(make: () => AnySim): void {
  const sim = make();
  expect(send(sim, '{"aam":2}')).toEqual([0]);
  expect(send(sim, 'G90 G21 G0 A30', 60_000)).toEqual([0]);
  expect(sim.device.snapshot().motors[3]).toBe(0);
  expect(send(sim, '{"aam":0}')).toEqual([0]);
  expect(send(sim, 'G0 X1', 60_000)).toEqual([0]);
  const s = sim.device.snapshot();
  expect(s.position[3]).toBeCloseTo(30, 6);
  expect(s.motors[3]).toBeCloseTo(30, 6); // disabled ignores A words, but its joint is its position
}

export function disabledMotor(make: () => AnySim): void {
  const sim = make();
  expect(send(sim, 'G90 G21 G0 Y10', 60_000)).toEqual([0]);
  expect(send(sim, '{"yam":0}')).toEqual([0]);
  expect(send(sim, 'G0 X1 Y30', 60_000)).toEqual([0]);
  const s = sim.device.snapshot();
  expect(s.position[1]).toBeCloseTo(10, 6);
  expect(s.motors[1]).toBeCloseTo(10, 6);
}

export function flushResync(make: () => AnySim): void {
  const sim = make();
  expect(send(sim, 'G90 G21 G0 Y20', 60_000)).toEqual([0]);
  sim.host.take();
  sim.host.sendLine('G1 X50 F600');
  sim.clock.advance(400);
  sim.host.send('!');
  sim.clock.advance(300);
  expect(sim.device.snapshot().hold).not.toBe(0);
  sim.device.settings.setRam('yam', 2);
  sim.host.send('%');
  sim.clock.advance(50);
  expect(sim.device.snapshot().plannerAvailable).toBeGreaterThan(0);
  expect(sim.device.snapshot().motors[1]).toBeCloseTo(20, 6); // the flush moved nothing
  sim.device.settings.setRam('yam', 1);
  sim.host.take();
  sim.host.sendLine('G0 X0');
  sim.clock.advance(60_000);
  // The step target was 0 after the resync; standard again, the next segment drives Y out by 20 more.
  expect(sim.device.snapshot().position[1]).toBeCloseTo(20, 6);
  expect(sim.device.snapshot().motors[1]).toBeCloseTo(40, 6);
}

export function heldMotor(make: () => AnySim): void {
  const sim = make();
  sim.host.take();
  sim.host.sendLine('G90 G21 G1 X50 F600');
  sim.clock.advance(400);
  sim.host.send('!');
  sim.clock.advance(2000);
  const s = sim.device.snapshot();
  expect(s.velocity).toBe(0);
  expect(s.motors[0]).toBeCloseTo(s.position[0], 9);
  expect(s.motors[0]).toBeGreaterThan(0);
}
