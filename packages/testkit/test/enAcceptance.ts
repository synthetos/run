import { expect } from 'vitest';
import { exceptions, enSim, get, replies, statuses } from './helpers.ts';

const ETX = '\x04';

export function idleHold(): void {
  const sim = enSim();
  const before = sim.device.snapshot();
  sim.host.send('!');
  sim.clock.advance(100);
  const after = sim.device.snapshot();
  expect(after.hold).toBe(0);
  expect(after.stat).toBe(before.stat);
  expect(after.motionState).toBe('stop');
  expect(sim.host.lines()).toEqual([]); // no report: nothing changed
  expect(get(sim, 'hold')).toBe(0);
}

export function standaloneDwellHold(): void {
  const sim = enSim();
  sim.host.sendLine('G4 P1');
  sim.clock.advance(200);
  expect(sim.device.snapshot().plannerAvailable).toBe(31); // the dwell is running
  sim.host.send('!');
  sim.clock.advance(100);
  expect(sim.device.snapshot().hold).toBe(0);
  expect(sim.device.snapshot().motionState).toBe('stop');
  sim.clock.advance(800);
  expect(sim.device.snapshot().plannerAvailable).toBe(32); // the dwell ran to the end
  expect(sim.device.snapshot().hold).toBe(0);
}

export function movingDwellHold(): void {
  const sim = enSim({ build: { fb: 450.02, fv: 0.97, hv: 8, layout: 10002 } });
  sim.host.sendLine('G4 P1');
  sim.host.sendLine('G1 X1 F600');
  sim.clock.advance(200);
  sim.host.send('!');
  sim.clock.advance(100);
  expect(sim.device.snapshot().hold).toBe(6);
  expect(sim.device.snapshot().motionState).toBe('hold');
  sim.clock.advance(1500);
  expect(sim.device.snapshot().hold).toBe(6);
  expect(sim.device.snapshot().position[0]).toBe(0); // the move behind the dwell has not started
  sim.host.send('~');
  sim.clock.advance(100);
  expect(sim.device.snapshot().hold).toBe(0);
  sim.clock.advance(1000);
  expect(sim.device.snapshot().position[0]).toBeGreaterThan(0);
}

export function movingHold(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X50 F600');
  sim.clock.advance(500);
  sim.host.send('!');
  sim.clock.advance(300);
  const s = sim.device.snapshot();
  expect(s.hold).toBe(6);
  expect(s.stat).toBe(6);
  expect(s.velocity).toBe(0);
  expect(s.position[0]).toBeLessThan(50);
}

export function alarmKill(): void {
  const sim = enSim();
  sim.host.sendLine('M3 S1000');
  sim.host.sendLine('G1 X100 F600');
  sim.host.sendLine('G1 X0');
  sim.clock.advance(500);
  expect(sim.device.snapshot().spindle).toBe('cw');
  expect(sim.device.snapshot().velocity).toBeGreaterThan(0);
  sim.host.take();
  sim.host.send(ETX);
  sim.clock.advance(3); // the byte arrives and the main loop raises the alarm
  const atKill = sim.device.snapshot();
  expect(atKill.spindle).toBe('off'); // immediate, while the machine is still decelerating
  expect(atKill.stat).toBe(2);
  sim.clock.advance(400);
  const after = sim.device.snapshot();
  expect(exceptions(sim.host.take()).map((e) => e.st)).toEqual([207]);
  expect(after.stat).toBe(2);
  expect(after.velocity).toBe(0);
  expect(after.plannerAvailable).toBe(32);
  expect(get(sim, 'qr')).toBe(32);
  expect(get(sim, 'stat')).toBe(2);
}

export function dwellKill(): void {
  const sim = enSim();
  sim.host.sendLine('M3');
  sim.host.sendLine('G4 P5');
  sim.clock.advance(300);
  sim.host.send(ETX);
  sim.clock.advance(20);
  const s = sim.device.snapshot();
  expect(s.stat).toBe(2);
  expect(s.spindle).toBe('off');
  expect(s.plannerAvailable).toBe(32);
}

export function ignoredFlush(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X10 F600');
  sim.host.sendLine('G1 X20');
  sim.clock.advance(300);
  sim.host.send('%');
  sim.clock.advance(50);
  expect(sim.device.snapshot().plannerAvailable).toBe(30);
  expect(sim.device.sideEffects.filter((e) => e.what === 'queue-flush')).toEqual([]);
  sim.clock.advance(2500);
  expect(sim.device.snapshot().position[0]).toBe(20);
  // idle as well: still nothing
  sim.host.send('%');
  sim.clock.advance(50);
  expect(sim.device.sideEffects.filter((e) => e.what === 'queue-flush')).toEqual([]);
}

export function heldFlush(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X50 F600');
  sim.host.sendLine('G1 X0');
  sim.clock.advance(400);
  sim.host.send('!');
  sim.clock.advance(300);
  expect(sim.device.snapshot().hold).toBe(6);
  sim.host.send('%{"stat":null}\n');
  sim.clock.advance(50);
  const s = sim.device.snapshot();
  expect(s.plannerAvailable).toBe(32);
  expect(s.hold).toBe(0);
  expect(replies(sim.host.lines()).some((r) => r.r['stat'] === 3)).toBe(true); // the line after the % ran
}

export function midlineFlush(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X5 % F100');
  sim.clock.advance(50);
  const r = replies(sim.host.lines());
  expect(r).toHaveLength(1);
  expect(r[0]?.f[1]).toBe(101);
  expect(r[0]?.r).toEqual({}); // jv=3: the gc echo is filtered on errors too (EN json_parser.c:916-930)
  sim.clock.advance(1000);
  expect(sim.device.snapshot().position[0]).toBe(0);
}

export function programPause(): void {
  const sim = enSim();
  sim.host.sendLine('M3');
  sim.host.sendLine('G1 X5 F600');
  sim.host.sendLine('M0');
  sim.host.sendLine('G1 X10');
  sim.clock.advance(1500);
  const paused = sim.device.snapshot();
  expect(paused.stat).toBe(3);
  expect(paused.hold).toBe(6);
  expect(paused.spindle).toBe('cw');
  expect(paused.position[0]).toBe(5);
  sim.clock.advance(2000);
  expect(sim.device.snapshot().position[0]).toBe(5); // stays paused
  sim.host.send('~');
  sim.clock.advance(1000);
  expect(sim.device.snapshot().position[0]).toBe(10);
  expect(sim.device.snapshot().stat).toBe(3);
  expect(sim.device.snapshot().hold).toBe(0);
}

/** Bench 201, 2026-12-31 (m1/table.md, O-2): held at N43 M1 the board still reported line 42, the last move's. */
export function programPauseLine(): void {
  const sim = enSim();
  for (const line of ['N7 G1 X5 F600', 'N8 M0', 'N9 G1 X10']) sim.host.sendLine(line);
  sim.clock.advance(1500);
  expect(sim.device.snapshot().hold).toBe(6);
  expect(get(sim, 'line')).toBe(7);
  sim.host.send('~');
  sim.clock.advance(200);
  expect(get(sim, 'line')).toBe(9);
}

export function bufferedProgramEnd(): void {
  const sim = enSim();
  for (let i = 1; i <= 22; i++) sim.host.sendLine(`G1 X${i * 10} F600`);
  sim.clock.advance(300);
  expect(sim.device.snapshot().plannerAvailable).toBeLessThan(12); // data lines now wait in the line pool
  sim.host.sendLine('M30');
  sim.clock.advance(100);
  sim.host.take();
  sim.host.send(ETX);
  sim.clock.advance(600);
  const lines = sim.host.take();
  expect(exceptions(lines).map((e) => e.st)).toEqual([207]);
  // No {clear} was sent, yet the buffered M30 ran and cleared the alarm: the H35 hazard.
  expect(statuses(lines)).toContain(0);
  const s = sim.device.snapshot();
  expect(s.stat).toBe(4);
  expect(s.machineState).toBe('programEnd');
}

export function standaloneProgramEnd(): void {
  const sim = enSim();
  sim.host.sendLine('{"alarm":null}');
  sim.host.sendLine('G1 X1 F100 M30');
  sim.host.sendLine('N7 M30');
  sim.clock.advance(100);
  const st = statuses(sim.host.lines());
  expect(st.slice(-2)).toEqual([204, 0]);
  expect(sim.device.snapshot().stat).toBe(4);
}

export function injectedOverrun(): void {
  // Bytes 13.. are the second line; losing byte 15 cuts it in two.
  const sim = enSim({}, { faults: { faults: [{ kind: 'ringOverrun', atByte: 15 }] } });
  sim.host.send('{"stat":null}\nG1 X1 F600\nG1 X2\n');
  sim.clock.advance(100);
  const lines = sim.host.lines();
  expect(statuses(lines)).toEqual([0, 13, 13, 204]);
  expect(exceptions(lines).map((e) => e.st)).toEqual([13]);
  expect(sim.device.snapshot().stat).toBe(2);
  sim.clock.advance(500);
  expect(sim.device.snapshot().position[0]).toBe(0); // nothing spliced ran
}

export function wireOverrun(): void {
  const sim = enSim();
  sim.host.sendLine('{"rxm":0}');
  sim.host.sendLine('{"ex":0}');
  sim.clock.advance(50);
  for (let i = 0; i < 40; i++) sim.host.sendLine('G4 P0.1'); // fills the planner: data lines wait
  sim.clock.advance(200);
  sim.host.take();
  const burst = Array.from({ length: 60 }, (_, k) => `G4 P0.${'0'.repeat(k % 5)}${(k % 9) + 1}`);
  sim.host.send(burst.map((l) => `${l}\n`).join(''));
  sim.clock.advance(12_000);
  const lines = sim.host.take();
  const lengths = new Set(burst.map((l) => l.length + 1));
  const r = replies(lines);
  const okLengths = r.filter((x) => x.f[1] === 0).map((x) => x.f[2]);
  expect(exceptions(lines).map((e) => e.st)).toContain(13);
  expect(r.some((x) => x.f[1] === 13)).toBe(true);
  for (const n of okLengths) expect(lengths.has(n as number)).toBe(true); // no OK reply of a length no sent line has
}

export function settingsDuringMotion(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X50 F600');
  sim.clock.advance(300);
  sim.host.take();
  sim.host.sendLine('{"xvm":1200}');
  sim.clock.advance(30);
  const lines = sim.host.take();
  expect(exceptions(lines)).toEqual([{ fb: 450.01, st: 106, msg: "COMMAND_NOT_ACCEPTED - Can't save when moving" }]);
  expect(statuses(lines)).toEqual([106]);
  expect(sim.device.settings.get('xvm')).toBe(1200);
  expect(sim.device.settings.eeprom['xvm']).toBe(800);
  sim.clock.advance(6000);
  sim.host.sendLine('{"xvm":1300}');
  sim.clock.advance(30);
  expect(sim.device.settings.eeprom['xvm']).toBe(1300);
}

export function persistentWriteStall(): void {
  const sim = enSim({ eepromWriteMs: 40 });
  sim.host.sendLine('{"xvm":1234}');
  sim.clock.advance(5);
  // The write is being saved: no answer yet, and a GET sent now is lost.
  expect(replies(sim.host.take())).toEqual([]);
  sim.host.sendLine('{"xfr":null}');
  sim.clock.advance(60);
  const lines = sim.host.take();
  expect(statuses(lines)).toEqual([0]);
  expect(replies(lines)[0]?.r).toEqual({ xvm: 1234 });
  expect(sim.device.settings.eeprom['xvm']).toBe(1234);
  expect(sim.device.eepromWrites).toBe(1);
  expect(sim.device.eepromLostBytes).toBe('{"xfr":null}\n'.length);
  // After the stall the board answers again; a write that changes nothing in EEPROM does not stall.
  sim.host.sendLine('{"xvm":1234}');
  sim.clock.advance(30);
  expect(statuses(sim.host.take())).toEqual([0]);
  expect(sim.device.eepromWrites).toBe(1);
  // Off by default: existing transcripts are unchanged.
  const plain = enSim();
  plain.host.sendLine('{"xvm":1300}');
  plain.clock.advance(30);
  expect(statuses(plain.host.take())).toEqual([0]);
}

export function motorReadSideEffect(): void {
  const sim = enSim();
  sim.host.sendLine('G1 X1 F600');
  sim.clock.advance(300);
  expect(sim.device.snapshot().motorsEnergized).toBe(true);
  sim.host.sendLine('{"md":null}');
  sim.clock.advance(30);
  expect(sim.device.snapshot().motorsEnergized).toBe(false);
  expect(sim.device.sideEffects.map((e) => `${e.what} ${e.via}`)).toContain('motors-deenergized GET md');
}
