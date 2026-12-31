import { expect } from 'vitest';
import { ModelGapError } from '../src/firmware/common.ts';
import { enSim, replies, reports, statuses } from './helpers.ts';

export function settingErrors(): void {
  const sim = enSim();
  sim.host.sendLine('{"fb":451}'); // read-only
  sim.host.sendLine('{"jv":7}'); // out of range
  sim.host.sendLine('{"nosuch":1}');
  sim.host.sendLine('{"xvm":"fast"}');
  sim.host.sendLine('{"gc":5}');
  sim.host.sendLine('{"fb":');
  sim.host.sendLine('{"spph":1}');
  sim.clock.advance(100);
  expect(statuses(sim.host.lines())).toEqual([104, 110, 100, 116, 116, 111, 17]);
  expect(replies(sim.host.lines())[5]?.r).toEqual({ err: '{"fb":' });
}

export function spindlePolarity(): void {
  const sim = enSim();
  sim.host.sendLine('M3');
  sim.host.sendLine('{"spep":0}');
  sim.host.sendLine('M5');
  sim.host.sendLine('{"spep":0}');
  sim.clock.advance(100);
  expect(statuses(sim.host.lines())).toEqual([0, 106, 0, 0]);
}

export function intervalAndGcode(): void {
  const sim = enSim();
  sim.host.sendLine('{"si":50}');
  sim.host.sendLine('{"gc":"G1 X2 F600"}');
  sim.clock.advance(500);
  expect(replies(sim.host.lines())[0]?.r).toEqual({ si: 100 });
  expect(sim.device.snapshot().position[0]).toBe(2);
}

export function verbosity(): void {
  const sim = enSim();
  sim.host.sendLine('{"jv":5}');
  sim.host.sendLine('G4 P0');
  sim.host.sendLine('{"jv":4}');
  sim.host.sendLine('N12 G4 P0');
  sim.host.sendLine('M5');
  sim.host.sendLine('{"js":0}');
  sim.host.sendLine('{"fb":null}');
  sim.host.sendLine('{"jv":0}');
  sim.host.sendLine('{"fb":null}');
  sim.clock.advance(100);
  const lines = sim.host.lines();
  expect(lines).toContain('{"r":{"gc":"G4 P0"},"f":[3,0,10]}');
  // The number belongs to its own line: M5 after it answers without one.
  expect(lines.slice(3, 5)).toEqual(['{"r":{"n":12},"f":[3,0,10]}', '{"r":{},"f":[3,0,10]}']);
  expect(lines).toContain('{r:{fb:450.01},f:[3,0,10]}');
  expect(lines.filter((l) => l.includes('fb'))).toHaveLength(1);
}

export function groupReads(): void {
  const sim = enSim();
  sim.host.sendLine('{"mpo":null}');
  sim.host.sendLine('{"me":null}');
  sim.host.sendLine('{"adc3":null}');
  sim.host.sendLine('{"help":null}');
  sim.clock.advance(50);
  expect(replies(sim.host.lines())[0]?.r).toEqual({ mpo: { x: 0, y: 0, z: 0, a: 0, b: 0, c: 0 } });
  expect(sim.device.snapshot().motorsEnergized).toBe(true);
  expect(sim.device.sideEffects.map((e) => e.what)).toEqual(['motors-energized', 'adc-conversion', 'help-text']);
}

export function actionSettings(): void {
  const sim = enSim();
  sim.host.sendLine('{"me":5}');
  sim.host.sendLine('{"md":1}');
  sim.host.sendLine('{"shutd":1}');
  sim.clock.advance(50);
  expect(sim.device.snapshot().stat).toBe(12);
  expect(sim.device.snapshot().motorsEnergized).toBe(false);
  sim.host.sendLine('{"clear":null}');
  sim.host.sendLine('{"alarm":1}');
  sim.clock.advance(50);
  expect(sim.device.snapshot().stat).toBe(2);
  sim.host.sendLine('{"clear":null}');
  sim.host.sendLine('{"panic":1}');
  sim.clock.advance(50);
  expect(sim.device.snapshot().stat).toBe(13);
}

export function dangerousSettings(): void {
  for (const line of ['{"x":{"vm":100}}', '{"baud":5}', '{"boot":1}', '{"defa":1}']) {
    const sim = enSim();
    sim.host.sendLine(line);
    expect(() => sim.clock.advance(20), line).toThrow(ModelGapError);
  }
}

export function queueReports(): void {
  const sim = enSim();
  sim.host.sendLine('{"qv":1}');
  sim.host.sendLine('{"sv":0}');
  sim.host.sendLine('G4 P0.1');
  sim.clock.advance(300);
  const qr = sim.host.lines().filter((l) => l.startsWith('{"qr"'));
  expect(qr).toEqual(['{"qr":31}', '{"qr":32}']);
  expect(reports(sim.host.lines())).toEqual([]);
}

export function hostPause(): void {
  const sim = enSim();
  sim.host.send('\x13');
  sim.host.sendLine('{"fb":null}');
  sim.clock.advance(200);
  expect(sim.host.lines()).toEqual([]);
  sim.host.send('\x11');
  sim.clock.advance(20);
  expect(replies(sim.host.lines())).toHaveLength(1);
}

export function characterFlow(): void {
  const sim = enSim();
  sim.host.sendLine('{"rxm":0}');
  for (let i = 0; i < 21; i++) sim.host.sendLine('G4 P0.5');
  sim.clock.advance(100);
  sim.host.take();
  sim.host.sendLine('G4 P0.5');
  sim.host.sendLine('{"stat":null}');
  sim.clock.advance(200);
  expect(sim.host.take()).toEqual([]); // the control line is stuck behind the held data line
  sim.clock.advance(1000);
  expect(replies(sim.host.take()).map((r) => r.r)).toEqual([{}, { stat: 1 }]);
}

export function characterOverflow(): void {
  const sim = enSim();
  sim.host.sendLine('{"rxm":0}');
  sim.clock.advance(20);
  sim.host.take();
  sim.host.sendLine('x'.repeat(300));
  sim.clock.advance(100);
  const r = replies(sim.host.take());
  expect(r.map((x) => x.f[1])).toEqual([107]);
}
