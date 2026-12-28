import { expect } from 'vitest';
import { decodeInbound } from '@synthetos/protocol';
import { checksum440 } from '../src/firmware/tg440.ts';
import { bytes } from '../src/bytes.ts';
import { enSim, exceptions, get, replies, statuses, tgSim } from './helpers.ts';

export function footerChecksum(): void {
  const sim = tgSim();
  sim.host.sendLine('{"fb":null}');
  sim.host.sendLine('{"nosuch":null}');
  sim.clock.advance(30);
  const r = replies(sim.host.lines());
  expect(r.map((x) => x.f.slice(0, 3))).toEqual([
    [1, 0, 12],
    [1, 100, 16],
  ]);
  for (const line of sim.host.lines()) {
    const [event] = decodeInbound([bytes(`${line}\n`)]);
    expect(event?.kind).toBe('Response');
  }
  // EN-HIL fixtures captured from a 440.20 board (tests/hil/tests/test_harness_offline.py:7-10).
  expect(checksum440('{"r":{"fb":440.20},"f":[1,0,12')).toBe(1645);
  expect(checksum440('{"r":{},"f":[1,132,5')).toBe(6965);
}

export function bootResponses(): void {
  const sim = tgSim({ start: 'boot' });
  sim.clock.advance(1100);
  const r = replies(sim.host.lines());
  expect(r.map((x) => [x.r['msg'], x.f[1]])).toEqual([
    ['Initializing configs to default settings', 15],
    ['SYSTEM READY', 0],
  ]);
  const events = decodeInbound([bytes(sim.host.lines().map((l) => `${l}\n`).join(''))]);
  expect(events.map((e) => (e.kind === 'Banner' ? `${e.shape}:${e.ready}` : e.kind))).toEqual(['r-footer:false', 'r-footer:true']);
}

export function plannerCapacity(): void {
  const sim = tgSim();
  for (let i = 0; i < 28; i++) sim.host.sendLine('G4 P1');
  sim.clock.advance(100);
  expect(sim.device.snapshot().plannerAvailable).toBe(4); // still enough headroom for one more line
  sim.host.sendLine('G4 P1');
  sim.clock.advance(50);
  expect(sim.device.snapshot().plannerAvailable).toBe(3);
  sim.host.take();
  sim.host.sendLine('{"stat":null}');
  sim.clock.advance(500);
  expect(sim.host.take()).toEqual([]); // waits behind the planner
  sim.clock.advance(1000); // the first dwell ends: 4 free again
  expect(replies(sim.host.take()).map((x) => x.r)).toEqual([{ stat: 1 }]);
}

export function previousStatus(): void {
  const sim = tgSim();
  expect(get(sim, 'stat')).toBe(1);
  sim.host.sendLine('G1 X5 F600');
  sim.clock.advance(100);
  expect(sim.device.snapshot().stat).toBe(5);
  sim.clock.advance(1000);
  expect(sim.device.snapshot().stat).toBe(3);
}

export function settingsGate(): void {
  const sim = tgSim();
  sim.host.sendLine('G1 X50 F600');
  sim.clock.advance(300);
  sim.host.take();
  sim.host.sendLine('{"xvm":1200}');
  sim.clock.advance(30);
  const lines = sim.host.take();
  expect(exceptions(lines).map((e) => e.st)).toEqual([9]);
  expect(statuses(lines)).toEqual([0]);
  expect(sim.device.settings.get('xvm')).toBe(1200);
  expect(sim.device.settings.eeprom['xvm']).toBe(800);
}

export function persistence(): void {
  const eeprom = {};
  const first = tgSim({ eeprom });
  first.host.sendLine('{"xvm":700}');
  first.clock.advance(30);
  const again = tgSim({ eeprom, start: 'boot' });
  again.clock.advance(1100);
  // No "Loading configs" line: it is printed while jv is still 0 in RAM (TG config.c:134).
  expect(again.host.lines()).toHaveLength(1);
  expect(again.host.lines()[0]).toContain('SYSTEM READY');
  expect(get(again, 'xvm')).toBe(700);
  const other = tgSim({ eeprom: { __build: 449.01, xvm: 5 }, start: 'boot' });
  other.clock.advance(1100);
  expect(other.host.lines()[0]).toContain('Initializing configs');
  expect(get(other, 'xvm')).toBe(800);
}

export function firstPair(): void {
  const sim = tgSim();
  sim.host.sendLine('{"fv":null,"hp":null}');
  sim.host.sendLine('{"fb":null,"tid":3}');
  sim.clock.advance(30);
  const r = replies(sim.host.lines());
  expect(r[0]?.r).toEqual({ fv: 0.97, hp: null });
  expect(r[1]?.f[1]).toBe(100);
  expect(r[1]?.tid).toBeUndefined();
}

export function partialGcode(): void {
  const quoted = tgSim();
  quoted.host.send('G0 X1');
  quoted.host.sendLine('{"sr":null}');
  quoted.clock.advance(2000);
  expect(statuses(quoted.host.lines())[0]).toBe(0);
  expect(quoted.device.snapshot().position[0]).not.toBe(0);

  const bare = tgSim();
  bare.host.send('G0 X1');
  bare.host.sendLine('{sr:null}');
  bare.clock.advance(2000);
  expect(statuses(bare.host.lines())[0]).not.toBe(0);
  expect(bare.device.snapshot().position.every((v) => v === 0)).toBe(true);
}

export function bareStatus(): void {
  const sim = tgSim();
  sim.host.sendLine('{sr:null}');
  sim.clock.advance(30);
  const r = replies(sim.host.lines());
  expect(r[0]?.f[1]).toBe(0);
  expect(r[0]?.r).toHaveProperty('sr');
}

export function motorReadSideEffect(): void {
  const sim = tgSim();
  sim.host.sendLine('G1 X1 F600');
  sim.clock.advance(300);
  expect(sim.device.snapshot().motorsEnergized).toBe(true);
  sim.host.sendLine('{"md":null}');
  sim.clock.advance(30);
  expect(sim.device.snapshot().motorsEnergized).toBe(false);
  expect(sim.device.sideEffects.map((e) => `${e.what} ${e.via}`)).toEqual(['motors-deenergized GET md']);
}

export function invalidCharacters(): void {
  const sim = tgSim();
  sim.host.sendLine('G1 X0.001*9 F600');
  sim.clock.advance(500);
  expect(statuses(sim.host.lines())).toEqual([0]);
  expect(sim.device.snapshot().position[0]).toBeCloseTo(0.0019, 9);
  const en = enSim();
  en.host.sendLine('G1 X0.001*9 F600');
  en.clock.advance(500);
  expect(statuses(en.host.lines())).toEqual([101]); // EN keeps the * and fails the line (E161)
}
