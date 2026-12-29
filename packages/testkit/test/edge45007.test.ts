import { expect, it } from 'vitest';
import { enSim, statuses } from './helpers.ts';

const simFor = (fb: number) => enSim({ build: { fb, fv: 0.97, hv: 8, layout: 10003 } });

it.each(['G28', 'G30'])('EN-NAMED-RETURN: %s selects the second leg by firmware', code => {
  for (const fb of [450.06, 450.07, 450.08]) {
    const sim = simFor(fb);
    for (const line of ['G0 X1 Z2', code + '.1', 'G0 X4 Z5', 'G91 ' + code + ' Z0']) sim.host.sendLine(line);
    sim.clock.advance(5000);
    expect(statuses(sim.host.take())).toEqual([0, 0, 0, 0]);
    expect(sim.device.snapshot().position.slice(0, 3)).toEqual([fb >= 450.07 ? 4 : 1, 0, 2]);
    sim.host.sendLine(code);
    sim.clock.advance(2000);
    expect(sim.device.snapshot().position.slice(0, 3)).toEqual([1, 0, 2]);
  }
});

it('[EN-NUL-LINE] 450.07 refuses malformed lines once without executing a prefix or dropping the next reply', () => {
  const sim = simFor(450.07);
  sim.host.send(' \0 \n\0G0 X3\nG0 X4\0Y2\nG0 X5\xff\nG0 Z1\n');
  sim.clock.advance(5000);
  expect(statuses(sim.host.take())).toEqual([101, 101, 101, 0]);
  expect(sim.device.snapshot().position.slice(0, 3)).toEqual([0, 0, 1]);
});

it('legacy line mode drops a leading NUL and executes only the prefix before a later NUL', () => {
  const sim = simFor(450.06);
  sim.host.send('\0G0 X3\nG0 X4\0Y2\nG0 Z1\n');
  sim.clock.advance(5000);
  expect(statuses(sim.host.take())).toEqual([0, 0]);
  expect(sim.device.snapshot().position.slice(0, 3)).toEqual([4, 0, 1]);
});

it('[EN-NAMED-RETURN] ignores a disabled axis on the stored return', () => {
  const sim = simFor(450.07);
  for (const line of ['G0 X2 Z2', 'G28.1', 'G0 X5 Z5']) sim.host.sendLine(line);
  sim.clock.advance(3000);
  sim.host.sendLine('{"xam":0}');
  sim.clock.advance(200);
  sim.host.sendLine('G28');
  sim.clock.advance(3000);
  expect(statuses(sim.host.take())).toEqual([0, 0, 0, 0, 0]);
  expect(sim.device.snapshot().position.slice(0, 3)).toEqual([5, 0, 2]);
});
