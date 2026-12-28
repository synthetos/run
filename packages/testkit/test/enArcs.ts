import { expect } from 'vitest';
import { send, type AnySim } from './firmwareRig.ts';
import { enSim, exceptions, statuses } from './helpers.ts';

/** Move to (x, y) in machine coordinates with G0 and wait for it. */
function park(sim: AnySim, x: number, y: number): void {
  expect(send(sim, `G90 G0 X${x} Y${y}`, 100_000)).toEqual([0]);
  expect(sim.device.snapshot().motionState).toBe('stop');
}

export function nearCoincidence(): void {
  const sim = enSim();
  expect(send(sim, 'G3 X0.000001 Y0 I0 J10 F100')).toEqual([0]);
  // 62.83 mm at 100 mm/min is ~37.7 s; half way round a CCW circle about (0,10) is (0,20).
  sim.clock.advance(1000);
  expect(sim.device.snapshot().motionState).toBe('run');
  sim.clock.advance(18_850 - 1000);
  const mid = sim.device.snapshot().position;
  expect(mid[0]).toBeCloseTo(0, 0);
  expect(mid[1]).toBeCloseTo(20, 0);
  sim.clock.advance(20_000);
  expect(sim.device.snapshot().motionState).toBe('stop');
  expect(sim.device.snapshot().position[0]).toBeCloseTo(0, 5);
}

export function clockwiseCoincidence(): void {
  const sim = enSim();
  expect(send(sim, 'G2 X0.000001 Y0 I0 J10 F100')).toEqual([0]);
  sim.clock.advance(18_850);
  const mid = sim.device.snapshot().position;
  expect(mid[1]).toBeCloseTo(20, 0);
  expect(sim.device.snapshot().motionState).toBe('run');
}

export function float32Coincidence(): void {
  const sim = enSim();
  park(sim, 1000, 0);
  expect(send(sim, 'G3 X1000.00003 Y0 I0 J10 F100')).toEqual([0]);
  sim.clock.advance(18_850);
  expect(sim.device.snapshot().position[1]).toBeCloseTo(20, 0);
}

export function outsideTolerance(): void {
  const sim = enSim();
  sim.host.sendLine('G3 X0.000011 Y0 I0 J10 F100');
  sim.clock.advance(30);
  const lines = sim.host.take();
  expect(statuses(lines)).toEqual([159]);
  expect(exceptions(lines).map((e) => e.st)).toEqual([159]);
  expect(sim.device.snapshot().machineState).toBe('alarm');
  expect(sim.device.snapshot().position[0]).toBe(0);
}

export function clockwiseOutsideTolerance(): void {
  const sim = enSim();
  expect(send(sim, 'G2 X0.000011 Y0 I0 J10 F100')).toEqual([0]);
  sim.clock.advance(18_850);
  expect(sim.device.snapshot().position[1]).toBeCloseTo(20, 0);
}

export function distinctEndpoint(): void {
  const sim = enSim();
  expect(send(sim, 'G3 X0.0002 Y0 I0 J10 F100', 1000)).toEqual([0]);
  expect(sim.device.snapshot().motionState).toBe('stop');
  expect(sim.device.snapshot().position[0]).toBeCloseTo(0.0002, 6);
}

export function modalCenter(): void {
  const sim = enSim();
  expect(send(sim, 'G2 X0 Y20 I0 J10 F600', 5000)).toEqual([0]);
  expect(sim.device.snapshot().position[1]).toBeCloseTo(20, 4);
  // plan_arc.c:145-149: no G2/G3 word, no offsets, no radius: STAT_OK and no motion.
  expect(send(sim, 'X5', 2000)).toEqual([0]);
  expect(sim.device.snapshot().position[0]).toBeCloseTo(0, 4);
  // Offsets with no plane end point: a full circle (plan_arc.c:184-192).
  expect(send(sim, 'I0 J-10', 100)).toEqual([0]);
  expect(sim.device.snapshot().motionState).toBe('run');
  sim.clock.advance(3092); // half of 62.83 mm at 600 mm/min after the 50 ms startup delay
  expect(sim.device.snapshot().position[1]).toBeCloseTo(0, 0);
}

export function branchCut(): void {
  for (const code of ['G2', 'G3']) {
    const sim = enSim();
    expect(send(sim, `${code} X0 Y-0.000001 I-10 J0 F600`, 100)).toEqual([0]);
    sim.clock.advance(3092); // half of 62.83 mm at 600 mm/min: the far side of the circle about (-10,0)
    expect(sim.device.snapshot().position[0]).toBeCloseTo(-20, 0);
  }
}

export function feedOnly(): void {
  const sim = enSim();
  expect(send(sim, 'G2 F100')).toEqual([0]);
  expect(sim.device.snapshot().machineState).not.toBe('alarm');
  expect(sim.device.snapshot().motionState).toBe('stop');
}

export function wholeTurns(): void {
  const sim = enSim();
  // quarter arc CW from (0,0) about (0,10) to (-10,10)... G2 increases θ: from θ=π to 3π/2 ends at (-10,10).
  expect(send(sim, 'G2 X-10 Y10 I0 J10 P1 F600')).toEqual([0]);
  // 1.25 turns of r=10 is 78.54 mm: 7.85 s at 600 mm/min; a plain quarter arc is 1.57 s.
  sim.clock.advance(3000);
  expect(sim.device.snapshot().motionState).toBe('run');
  sim.clock.advance(6000);
  expect(sim.device.snapshot().motionState).toBe('stop');
  expect(sim.device.snapshot().position[0]).toBeCloseTo(-10, 4);
}

export function invalidCenter(): void {
  const sim = enSim();
  expect(send(sim, 'G2 X0 Y25 I0 J10 F600')).toEqual([154]);
  expect(sim.device.snapshot().machineState).toBe('alarm');
}
