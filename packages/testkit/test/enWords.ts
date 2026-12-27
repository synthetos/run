import { expect } from 'vitest';
import { ModelGapError } from '../src/firmware/common.ts';
import { enSim, exceptions, get, statuses } from './helpers.ts';

export function invalidWords(): void {
  const sim = enSim();
  const cases: [string, number][] = [
    ['G1 G0 X1', 133], // two motion codes (E152)
    ['M3 M5', 133],
    ['M7 M9', 133],
    ['G17 G18', 133],
    ['G20 G21', 133],
    ['G54 G55', 133],
    ['G90 G91', 133],
    ['G90.1 G91.1', 133],
    ['G4 G92 X0', 133],
    ['G59.1', 131], // a dotted code that takes no sub-code (E150)
    ['G1.25 X1', 131],
    ['G1000', 131],
    ['M3.1', 132],
    ['M48', 132],
    ['M1000', 132],
    ['M99', 132],
    ['G99', 131],
    ['T40', 181], // beyond TOOL_SELECT_MAX (E154)
    ['T1.5', 181],
    ['F-1', 108],
    ['S-5', 179],
    ['G4 P-1', 163],
    ['L2.5', 173],
    ['Q1', 131], // an unsupported word letter is an error, not an alarm (E042)
    ['G80 X1', 135],
    ['G53 G2 X1 I1', 145],
    ['G1 X1', 142], // no feed rate yet
    ['G1 X1E5 F100', 131], // E159: E is a word letter
  ];
  for (const [line] of cases) sim.host.sendLine(line);
  sim.clock.advance(200);
  expect(statuses(sim.host.lines())).toEqual(cases.map(([, st]) => st));
  expect(sim.device.snapshot().position).toEqual([0, 0, 0, 0, 0, 0]);
  expect(sim.device.snapshot().stat).toBe(1); // none of them alarmed
}

export function commentsAndBlockDelete(): void {
  const sim = enSim();
  sim.host.sendLine('(just a comment)');
  sim.host.sendLine('/G1 X1 F600');
  sim.host.sendLine('N10 G4 P0.01');
  sim.host.sendLine('%');
  sim.clock.advance(100);
  expect(statuses(sim.host.lines())).toEqual([0, 3, 0]); // a lone % at a line start is trapped
}

export function workOffsets(): void {
  const sim = enSim();
  sim.host.sendLine('G92 X10');
  sim.clock.advance(20);
  expect(get(sim, 'posx')).toBe(10);
  sim.host.sendLine('G1 X20 F6000'); // the feed is limited to xfr=800 mm/min
  sim.clock.advance(1000);
  expect(sim.device.snapshot().position[0]).toBe(10);
  expect(get(sim, 'posx')).toBe(20);
  expect(get(sim, 'ofsx')).toBe(-10);
  sim.host.sendLine('G53 G0 X0');
  sim.clock.advance(1500);
  expect(sim.device.snapshot().position[0]).toBe(0);
  sim.host.sendLine('G92.1');
  sim.clock.advance(20);
  expect(get(sim, 'posx')).toBe(0);
}

export function inchMode(): void {
  const sim = enSim();
  sim.host.sendLine('G20');
  sim.host.sendLine('G91');
  sim.host.sendLine('G1 X1 F30');
  sim.clock.advance(3000);
  expect(sim.device.snapshot().position[0]).toBe(Math.fround(25.4)); // float32 target, as on the board
  expect(get(sim, 'posx')).toBe(1);
  expect(get(sim, 'unit')).toBe(0);
  expect(get(sim, 'dist')).toBe(1);
  sim.host.sendLine('{"xtm":2}');
  sim.clock.advance(20);
  expect(sim.device.settings.get('xtm')).toBeCloseTo(50.8, 9); // set_flu stores millimetres
}

export function toolSelection(): void {
  const sim = enSim();
  sim.host.sendLine('T2');
  sim.clock.advance(20);
  expect(get(sim, 'tool')).toBe(0);
  sim.host.sendLine('G1 X20 F600');
  sim.host.sendLine('M6');
  sim.clock.advance(50);
  expect(get(sim, 'tool')).toBe(0); // the move is still running; M6 waits behind it
  sim.clock.advance(4000);
  expect(get(sim, 'tool')).toBe(2);
}

export function coolant(): void {
  const sim = enSim();
  sim.host.sendLine('T3 M6');
  sim.host.sendLine('M7');
  sim.host.sendLine('M8');
  sim.clock.advance(20);
  expect(sim.device.snapshot().coolant).toEqual({ mist: true, flood: true });
  expect(get(sim, 'tool')).toBe(3);
  sim.host.sendLine('M9');
  sim.clock.advance(20);
  expect(sim.device.snapshot().coolant).toEqual({ mist: false, flood: false });
}

export function coordinateSystems(): void {
  const sim = enSim();
  sim.host.sendLine('G0 X5 Y2');
  sim.clock.advance(2000);
  sim.host.sendLine('G10 L20 P1 X0 Y1');
  sim.clock.advance(20);
  expect(sim.device.settings.num('g54x')).toBeCloseTo(5, 6);
  expect(sim.device.settings.num('g54y')).toBeCloseTo(1, 6);
  expect(sim.device.settings.eeprom['g54x']).toBeCloseTo(5, 6);
  sim.host.sendLine('G10 L2 P2 Z-3');
  sim.clock.advance(20);
  expect(sim.device.settings.num('g55z')).toBe(-3);
  for (const line of ['G10 L1 P1 X0', 'G10 L20 P7 X0', 'G10 L20 X0']) {
    const s = enSim();
    s.host.take();
    s.host.sendLine(line);
    s.clock.advance(20);
    expect(statuses(s.host.take()), line).not.toContain(0);
  }
}

export function unsupportedFeatures(): void {
  for (const line of ['G28.1', 'G28', 'M114', 'G2 X1 R1 F100']) {
    const sim = enSim();
    sim.host.sendLine(line);
    expect(() => sim.clock.advance(20), line).toThrow(ModelGapError);
  }
  const plane = enSim();
  plane.host.sendLine('G18 G2 X1 I1 F100');
  expect(() => plane.clock.advance(20)).toThrow(ModelGapError);
}

export function missingCenter(): void {
  const sim = enSim();
  sim.host.sendLine('G2 X1 F100');
  sim.clock.advance(20);
  expect(exceptions(sim.host.lines()).map((e) => e.st)).toEqual([157]);
  expect(sim.device.snapshot().stat).toBe(2);
}
