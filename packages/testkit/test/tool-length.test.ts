/** G43.1 and G49 in X, Y and Z on the simulated edge-next board (LIM-EN-TOOL-LENGTH; @cite EN 450.08 cm_coords.c:124, :362, :476, :624, :729-750). */
import { expect, it } from 'vitest';
import { ModelGapError } from '../src/firmware/common.ts';
import { enSim, get, statuses } from './helpers.ts';

function sent(...lines: string[]) {
  const sim = enSim();
  for (const line of lines) {
    sim.host.sendLine(line);
    sim.clock.advance(3000);
  }
  return { sim, z: sim.device.snapshot().position[2], answers: statuses(sim.host.take()) };
}

it('G43.1 moves nothing itself; the next work move goes higher by it, a G53 or G91 move does not', () => {
  expect(sent('G0 X0', 'G43.1 Z3').z).toBe(0);
  const work = sent('G43.1 Z3', 'G0 Z1');
  expect([work.z, get(work.sim, 'ofsz'), work.answers]).toEqual([4, 3, [0, 0]]);
  expect(sent('G43.1 Z3', 'G53 G0 Z1').z).toBe(1);
  expect(sent('G43.1 Z3', 'G91 G0 Z1').z).toBe(1);
  expect(sent('G20', 'G43.1 Z1', 'G0 Z0').z).toBeCloseTo(25.4, 6);
});

it('G49 takes it away; a second G43.1 replaces it; a program end keeps it', () => {
  expect(sent('G43.1 Z3', 'G49', 'G0 Z1').z).toBe(1);
  expect(sent('G43.1 Z3', 'G43.1 Z2', 'G0 Z1').z).toBe(3);
  expect(sent('G43.1 Z3', 'M30', 'G0 Z1').z).toBe(4);
});

it('G10 L20 and G92 set the zero with the tool length taken off', () => {
  const zero = sent('G43.1 Z3', 'G0 Z2', 'G10 L20 P1 Z0', 'G0 Z1');
  expect([zero.z, get(zero.sim, 'g54z')]).toEqual([6, 2]);
  expect(sent('G43.1 Z3', 'G0 Z2', 'G92 Z0', 'G0 Z1').z).toBe(6);
});

it('two of them on a line, and one without an axis, are refused; a rotary tool length is not modelled', () => {
  expect(sent('G43.1 G49 Z1').answers).not.toContain(0);
  expect(sent('G43.1').answers).not.toContain(0);
  expect(() => sent('G43.1 A5')).toThrow(ModelGapError);
});
