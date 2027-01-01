/** When the board saves an offset a G10 changed, and what it loses meanwhile (edgeOffsetSave.ts; bench 2027-01-01). */
import { describe, expect, it } from 'vitest';
import { enSim, exceptions, replies } from './helpers.ts';

const SAVE = 30;
const ZERO3 = 'G10 L20 P1 X0 Y0 Z0';
const READ = '{"stat":null}';

function board(option: { offsetSaveMs?: number } = { offsetSaveMs: SAVE }) {
  const sim = enSim({ rxm: 1, ...option });
  sim.device.setMachinePosition({ x: 5, y: 6, z: 7 });
  const stored = () => sim.device.settings.eeprom['g54x'] ?? 0;
  return { sim, stored };
}

/** A move with a zero sent in it; returns when the board has reported that it rests. */
function zeroInMotion(line = ZERO3) {
  const b = board();
  b.sim.host.sendLine('G1 X7 F600');
  b.sim.clock.advance(50);
  b.sim.host.sendLine(line);
  b.sim.clock.advance(20);
  expect(replies(b.sim.host.take()).at(-1)?.f[1]).toBe(0);
  while (!b.sim.host.take().some((l) => l.includes('"stat":3'))) b.sim.clock.advance(1);
  return b;
}

describe('a zero at rest', () => {
  it('is saved before its answer, which comes after 100 ms and the save', () => {
    const { sim, stored } = board();
    sim.host.sendLine(ZERO3);
    sim.clock.advance(100);
    expect(stored()).toBe(0);
    expect(sim.host.take()).toEqual([]);
    sim.clock.advance(100);
    expect(replies(sim.host.take()).map((r) => r.f[1])).toEqual([0]);
    expect(stored()).toBe(5);
    expect(sim.device.eepromWrites).toBe(1);
  });

  it('that changes nothing is answered after the 100 ms', () => {
    const { sim } = board();
    sim.host.sendLine('G10 L2 P1 X0');
    sim.clock.advance(110);
    expect(replies(sim.host.take())).toHaveLength(1);
    expect(sim.device.eepromWrites).toBe(0);
  });

  it('with a byte right after it is answered at once and saved 250 ms after the last byte', () => {
    const { sim, stored } = board();
    sim.host.sendLine(ZERO3);
    sim.clock.advance(10);
    sim.host.sendLine(READ);
    sim.clock.advance(15);
    expect(replies(sim.host.take())).toHaveLength(2);
    sim.clock.advance(220);
    expect(stored()).toBe(0);
    sim.clock.advance(40);
    expect(stored()).toBe(5);
  });

  it('is saved at once without the option', () => {
    const { sim, stored } = board({});
    sim.host.sendLine(ZERO3);
    sim.clock.advance(10);
    expect(stored()).toBe(5);
    expect(replies(sim.host.take())).toHaveLength(1);
  });
});

describe('a zero in motion', () => {
  it('is not saved while the machine moves, and a read in the save is lost and raises the alarm', () => {
    const { sim, stored } = zeroInMotion();
    sim.clock.advance(240);
    expect(stored()).toBe(0);
    sim.clock.advance(30);
    expect(stored()).not.toBe(0);
    sim.host.sendLine(READ);
    sim.clock.advance(200);
    const lines = sim.host.take();
    expect(exceptions(lines).map((e) => e.st)).toEqual([13]);
    expect(replies(lines).every((r) => r.f[1] === 13)).toBe(true);
    expect(sim.device.snapshot().machineState).toBe('alarm');
  });

  it('loses nothing before the save or after it', () => {
    const { sim } = zeroInMotion();
    sim.clock.advance(200);
    sim.host.sendLine(READ);
    sim.clock.advance(250 + 3 * SAVE + 30);
    sim.host.sendLine(READ);
    sim.clock.advance(20);
    const lines = sim.host.take();
    expect(exceptions(lines)).toEqual([]);
    expect(replies(lines).map((r) => r.f[1])).toEqual([0, 0]);
  });

  it('is saved between two reads once the board has rested for 5 s', () => {
    const { sim, stored } = zeroInMotion();
    for (let i = 0; i < 45; i++) {
      sim.host.sendLine(READ);
      sim.clock.advance(100);
    }
    expect(stored()).toBe(0);
    for (let i = 0; i < 7; i++) {
      sim.host.sendLine(READ);
      sim.clock.advance(100);
    }
    expect(stored()).not.toBe(0);
  });

  it('is forgotten by a reset before the save', () => {
    const { sim, stored } = zeroInMotion();
    sim.device.resetBoard();
    sim.clock.advance(3000);
    expect(stored()).toBe(0);
    expect(sim.device.eepromWrites).toBe(0);
  });
});

it('a reset while the board listens ends the wait', () => {
  const { sim, stored } = board();
  sim.host.sendLine(ZERO3);
  sim.clock.advance(50);
  sim.device.resetBoard();
  sim.clock.advance(3000);
  expect(stored()).toBe(0);
});
