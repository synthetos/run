import { expect } from 'vitest';
import { exceptions, enSim, statuses } from './helpers.ts';

const ETX = '\x04';

export function movingAlarm(): void {
  const sim = enSim();
  sim.host.sendLine('M8');
  sim.host.sendLine('G1 X50 F600');
  sim.clock.advance(400);
  sim.host.sendLine('{"alarm":null}');
  sim.clock.advance(5);
  expect(sim.device.snapshot().coolant.flood).toBe(false);
  sim.clock.advance(300);
  expect(sim.device.snapshot().plannerAvailable).toBe(32);
  sim.host.take();
  sim.host.sendLine('G1 X1');
  sim.host.sendLine('{"stat":null}');
  sim.clock.advance(50);
  expect(statuses(sim.host.take())).toEqual([204, 0]);
}

export function alarmedSettings(): void {
  const sim = enSim();
  sim.host.sendLine('{"alarm":null}');
  sim.host.sendLine('{"xvm":1000}');
  sim.host.sendLine('{"clear":true}');
  sim.host.sendLine('{"clear":null}');
  sim.host.sendLine('{"xvm":1000}');
  sim.clock.advance(50);
  expect(statuses(sim.host.lines())).toEqual([0, 204, 204, 0, 0]);
  expect(sim.device.snapshot().stat).toBe(3);
}

export function inhibitedOutputs(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X1 F600');
  sim.host.sendLine('G4 P0.5');
  sim.host.sendLine('M3');
  sim.host.sendLine('G1 X40');
  sim.clock.advance(300); // in the dwell, after a move: motion is RUN
  sim.host.sendLine('{"alarm":null}');
  sim.clock.advance(600); // the dwell ends and the queued M3 runs
  expect(sim.device.snapshot().spindle).toBe('off');
  expect(sim.device.snapshot().stat).toBe(2);
}

export function cycleEndAlarm(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X1 F600');
  sim.host.sendLine('G4 P0.5');
  sim.clock.advance(300);
  sim.host.send(ETX);
  sim.clock.advance(10);
  expect(sim.device.snapshot().stat).toBe(2);
  sim.clock.advance(600);
  expect(exceptions(sim.host.lines()).map((e) => e.st)).toEqual([207]);
  expect(sim.device.snapshot().stat).toBe(3); // the er 207 is the only lasting evidence
}

export function limitSwitch(): void {
  const sim = enSim({}, { faults: { faults: [{ kind: 'alarm', atMs: 300, cause: 'limitSwitch' }] } });
  sim.device.setHomed(['x', 'y', 'z']);
  sim.host.sendLine('G1 X50 F600');
  sim.clock.advance(600);
  expect(exceptions(sim.host.lines()).map((e) => e.st)).toEqual([203]);
  expect(exceptions(sim.host.lines())[0]?.msg).toBe("Limit hit [$clear to reset] - input 1");
  const s = sim.device.snapshot();
  expect(s.stat).toBe(2);
  expect(s.homed).toEqual([false, false, false, false, false, false]);
  expect(s.velocity).toBe(0);
}

export function shutdownState(): void {
  const sim = enSim();
  sim.host.sendLine('{"shutd":null}');
  sim.clock.advance(30);
  expect(sim.device.snapshot().stat).toBe(12);
  sim.host.sendLine('G1 X1 F100');
  sim.host.sendLine('{"clear":null}');
  sim.clock.advance(30);
  expect(statuses(sim.host.lines()).slice(-2)).toEqual([205, 0]);
  expect(sim.device.snapshot().stat).toBe(1);
}

export function panicState(): void {
  const sim = enSim();
  sim.host.sendLine('{"panic":null}');
  sim.host.sendLine('{"clear":null}');
  sim.clock.advance(30);
  expect(sim.device.snapshot().stat).toBe(13);
  sim.host.send('\x18');
  sim.clock.advance(1100);
  expect(sim.device.snapshot().stat).toBe(1);
}

export function linearSoftLimits(): void {
  const sim = enSim();
  sim.host.sendLine('{"sl":1}');
  sim.clock.advance(20);
  sim.device.setHomed(['x', 'y', 'z']);
  sim.host.sendLine('G1 X200 F600');
  sim.clock.advance(500);
  expect(statuses(sim.host.lines()).at(-1)).toBe(220);
  expect(exceptions(sim.host.lines()).map((e) => e.st)).toEqual([220]);
  expect(sim.device.snapshot().position[0]).toBe(0);
}

export function arcSoftLimits(): void {
  const sim = enSim();
  sim.host.sendLine('{"sl":1}');
  sim.host.sendLine('G0 X5 Y10');
  sim.clock.advance(3000);
  sim.device.setHomed(['x', 'y', 'z']);
  sim.host.take();
  // Half circles around (5,20), radius 10, both ends inside the 0..150 travel.
  // G3 from the bottom turns right through X=15: inside.
  sim.host.sendLine('G3 X5 Y30 I0 J10 F600');
  sim.clock.advance(50);
  expect(statuses(sim.host.take())).toEqual([0]);
  sim.clock.advance(5000);
  expect(sim.device.snapshot().position[1]).toBeCloseTo(30, 6);
  // G3 from the top turns left through X=-5: outside.
  sim.host.sendLine('G3 X5 Y10 I0 J-10');
  sim.clock.advance(50);
  const after = sim.host.take();
  expect(exceptions(after).map((e) => e.st)).toEqual([220]);
  expect(statuses(after)).toEqual([220]);
  sim.clock.advance(5000);
  expect(sim.device.snapshot().position[1]).toBeCloseTo(30, 6); // it never moved
}
