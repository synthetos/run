import { expect } from 'vitest';
import { enSim, get, replies, reports, statuses } from './helpers.ts';

const ETX = '\x04';

export function plannerCapacity(): void {
  const sim = enSim();
  for (let i = 0; i < 21; i++) sim.host.sendLine(`G4 P0.1`);
  sim.host.sendLine('G4 P0.1');
  sim.clock.advance(50);
  expect(sim.device.snapshot().plannerAvailable).toBe(11); // 21 queued; the 22nd waits
  expect(statuses(sim.host.lines())).toHaveLength(21);
  sim.clock.advance(200);
  expect(statuses(sim.host.lines())).toHaveLength(22);
}

export function startupDelay(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X10 F600');
  sim.clock.advance(40);
  expect(sim.device.snapshot().position[0]).toBe(0);
  sim.clock.advance(30);
  expect(sim.device.snapshot().position[0]).toBeGreaterThan(0);

  const held = enSim();
  held.host.sendLine('G1 X10 F600');
  held.clock.advance(20);
  held.host.send('!');
  held.clock.advance(5);
  expect(held.device.snapshot().hold).toBe(6);
  held.clock.advance(500);
  expect(held.device.snapshot().position[0]).toBe(0);
}

export function combinedState(): void {
  const sim = enSim();
  expect(get(sim, 'stat')).toBe(1);
  sim.host.sendLine('G1 X20 F600');
  sim.clock.advance(200);
  expect(sim.device.snapshot().stat).toBe(5);
  sim.host.send('!');
  sim.clock.advance(300);
  expect(sim.device.snapshot().stat).toBe(6);
  sim.host.send('~');
  sim.clock.advance(3000);
  expect(sim.device.snapshot().stat).toBe(3);
  sim.host.sendLine('M2');
  sim.clock.advance(50);
  expect(sim.device.snapshot().stat).toBe(4);
  sim.host.sendLine('{"alarm":null}');
  sim.clock.advance(50);
  expect(sim.device.snapshot().stat).toBe(2);
}

export function queuedSpindle(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X10 F600');
  sim.host.sendLine('M3');
  sim.clock.advance(500);
  expect(sim.device.snapshot().spindle).toBe('off'); // still behind the move
  sim.clock.advance(1000);
  expect(sim.device.snapshot().spindle).toBe('cw');
  sim.host.sendLine('G1 X0');
  sim.host.sendLine('M5');
  sim.clock.advance(300);
  sim.host.send('!');
  sim.clock.advance(1000);
  expect(sim.device.snapshot().spindle).toBe('cw'); // an M5 during a hold waits behind the held move
}

export function spindleReadouts(): void {
  const sim = enSim();
  expect([get(sim, 'spe'), get(sim, 'spc'), get(sim, 'spd'), get(sim, 'sps'), get(sim, 'cof'), get(sim, 'com')]).toEqual([0, 0, 0, 0, 0, 0]);
  sim.host.sendLine('G1 X10 F600');
  sim.host.sendLine('M4 S12000');
  sim.host.sendLine('M8');
  sim.clock.advance(300);
  expect(get(sim, 'spe')).toBe(0); // queued behind the move: the output is not driven yet
  sim.clock.advance(1500);
  expect([get(sim, 'spe'), get(sim, 'spc'), get(sim, 'spd'), get(sim, 'cof'), get(sim, 'com')]).toEqual([1, 2, 1, 1, 0]);
  expect(get(sim, 'sps')).toBeGreaterThan(0);
  sim.host.sendLine('M5');
  sim.host.sendLine('M9');
  sim.clock.advance(100);
  expect([get(sim, 'spe'), get(sim, 'spc'), get(sim, 'spd'), get(sim, 'sps'), get(sim, 'cof')]).toEqual([0, 0, 1, 0, 0]); // spd keeps CCW while off
}

export function programEnd(): void {
  const sim = enSim();
  sim.host.sendLine('M3');
  sim.host.sendLine('M8');
  sim.host.sendLine('G1 X5 F600');
  sim.host.sendLine('M2');
  sim.clock.advance(200);
  expect(sim.device.snapshot().spindle).toBe('cw');
  expect(sim.device.snapshot().coolant.flood).toBe(true);
  sim.clock.advance(1000);
  const s = sim.device.snapshot();
  expect(s.spindle).toBe('off');
  expect(s.coolant.flood).toBe(false);
  expect(s.stat).toBe(4);
}

export function optionalStop(): void {
  const off = enSim();
  off.host.sendLine('G1 X2 F600');
  off.host.sendLine('M1');
  off.host.sendLine('G1 X4');
  off.clock.advance(1500);
  expect(off.device.snapshot().position[0]).toBe(4);

  const on = enSim();
  on.host.sendLine('{"os":1}');
  on.host.sendLine('G1 X2 F600');
  on.host.sendLine('M1');
  on.host.sendLine('G1 X4');
  on.clock.advance(1500);
  expect(on.device.snapshot().position[0]).toBe(2);
  expect(on.device.snapshot().hold).toBe(6);
}

export function waitForDrain(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X5 F600');
  sim.host.sendLine('M400');
  sim.clock.advance(100);
  sim.host.sendLine('{"stat":null}');
  sim.clock.advance(50);
  expect(replies(sim.host.lines()).map((r) => r.r)).toEqual([{}, { stat: 5 }]);
  sim.clock.advance(1000);
  const r = replies(sim.host.lines());
  expect(r.at(-1)?.r).toEqual({ gc: 'M400' });
  expect(r.at(-1)?.f[1]).toBe(0);
  sim.host.sendLine('G1 X1 M400');
  sim.host.sendLine('N10 M400');
  sim.clock.advance(50);
  expect(statuses(sim.host.lines()).slice(-2)).toEqual([106, 0]);
}

export function alarmDuringDrain(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X50 F600');
  sim.host.sendLine('{"gc":"M400","tid":9}');
  sim.clock.advance(200);
  sim.host.send(ETX);
  sim.clock.advance(400);
  const last = replies(sim.host.lines()).at(-1);
  expect(last?.r).toEqual({ gc: 'M400' });
  expect(last?.tid).toBe(9);
  expect(last?.f[1]).toBe(204);
}

export function filteredReports(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X10 F600');
  sim.clock.advance(1300);
  const sr = reports(sim.host.lines());
  // The first change (the G1 parsed) requests a report; it prints si = 250 ms later with the values then.
  expect(sr[0]).toEqual({ posx: 2, feed: 600, vel: 600, momo: 1, stat: 5 });
  expect(sr.at(-1)).toEqual({ posx: 10, vel: 0, stat: 3 });
  const times = sim.host.timedLines().filter((l) => l.text.startsWith('{"sr"')).map((l) => l.t);
  // si is enforced at the board; arrival times at the host also carry the line's serialisation time.
  for (let i = 1; i < times.length; i++) expect((times[i] as number) - (times[i - 1] as number)).toBeGreaterThanOrEqual(240);
}
