import { expect, it } from 'vitest';
import { enSim, get, statuses } from './helpers.ts';

// 8a185ec3, bench-201/so/homing/{closed,stop}-{x,y,z}-1.verdict.json.
for (const fb of [450.08, 450.09]) it.each(['x', 'y', 'z'] as const)(fb + ' ends an interrupted or already closed %s search at the motor', axis => {
  for (const closed of [false, true]) {
    const sim = enSim({ build: { fb, fv: 0.97, hv: 8, layout: 10003 },
      ...(closed ? { closedHomeSwitch: axis } : { missingHomeSwitch: axis }), holdDecelMs: 160,
      eeprom: { __layout: 10003, [axis+'sx']: 0, [axis+'sn']: 1, [axis+'sv']: 400,
        [axis+'tm']: 0, [axis+'tn']: -78, [axis+'lb']: 5 } });
    const name = axis.toUpperCase();
    sim.host.sendLine('G28.2 ' + name + '0');
    sim.clock.advance(1600);
    if (!closed) sim.host.send('!');
    sim.clock.advance(1000);
    const lines = sim.host.take();
    expect(statuses(lines)).toEqual([0, closed ? 247 : 240]);
    expect(lines.join('')).toContain('Homing error - ' + name + ' axis');
    for (const [key, value] of Object.entries({ stat: 3, hold: 0, qr: 32, vel: 0, ['hom'+axis]: 0 })) {
      expect(get(sim, key), key).toBe(value);
    }
    const position = sim.device.snapshot().motors['xyz'.indexOf(axis)] ?? NaN;
    if (closed) expect(position).toBeCloseTo(5, 3);
    expect(Math.abs(position)).toBeGreaterThan(1);
    expect(Math.abs(position)).toBeLessThan(20);
    expect(get(sim, 'mpo' + axis)).toBeCloseTo(position, 2);
    sim.host.sendLine('G91 G0 ' + name + '0.5');
    sim.clock.advance(1000);
    expect(statuses(sim.host.take())).toEqual([0]);
    expect(get(sim, 'mpo' + axis)).toBeCloseTo(position + 0.5, 2);
  }
});
