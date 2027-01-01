/**
 * `ofs` after M2 or M30, as a real 450.08 board answered on 2026-12-31: `coor` and `g92` are the program end's at once
 * and `pos` is right, but `ofs` keeps the offset of the job's last cut until the next G-code line (LIM-EN-RUNTIME-OFFSET).
 */
import { expect, it } from 'vitest';
import { enSim, get } from './helpers.ts';

/** G54 at 3, 11 and G55 at -4.978, -6.606, as on that board. */
function board() {
  const sim = enSim();
  const send = (...lines: string[]) => {
    for (const line of lines) sim.host.sendLine(line);
    sim.clock.advance(4000);
    sim.host.take();
  };
  send('G10 L2 P1 X3 Y11', 'G10 L2 P2 X-4.978 Y-6.606', 'G21 G90 G54');
  return { send, read: (token: string) => get(sim, token), wait: (ms: number) => { sim.clock.advance(ms); sim.host.take(); } };
}

it.each(['M30', 'M2'])('a job in G55 ending in %s: back in G54, with the offset of G55 until the next G-code line', (end) => {
  const b = board();
  b.send('G55', 'G1 X5 Y7 F700', end);
  for (const ms of [0, 5000]) {
    b.wait(ms);
    expect(b.read('coor')).toBe(1);
    expect(b.read('ofs')).toMatchObject({ x: -4.978, y: -6.606 });
    expect(b.read('mpo')).toMatchObject({ x: 0.022, y: 0.394 });
    expect(b.read('pos')).toMatchObject({ x: -2.978, y: -10.606 });
  }
  b.send('G90 G21');
  expect(b.read('ofs')).toMatchObject({ x: 3, y: 11 });
});

it('a job with a G92 ending in M30: no G92, but its shift stays in ofs until the next G-code line', () => {
  const b = board();
  b.send('G0 X2 Y0', 'G92 X0 Y0', 'G1 X1 Y1 F700');
  expect(b.read('ofs')).toMatchObject({ x: 5, y: 11 });
  b.send('M30');
  expect(b.read('g92')).toMatchObject({ x: 0, y: 0 });
  expect(b.read('ofs')).toMatchObject({ x: 5, y: 11 });
  expect(b.read('pos')).toMatchObject({ x: 3, y: 1 });
  b.send('G92.1');
  expect(b.read('ofs')).toMatchObject({ x: 3, y: 11 });
});

it('a zero set right after such a job reads back right: G10 L20 brings ofs up to date', () => {
  const b = board();
  b.send('G55', 'G1 X5 Y7 F700', 'M30', 'G10 L20 P1 X0 Y0');
  expect(b.read('ofs')).toMatchObject({ x: 0.022, y: 0.394 });
});

it('a line that is not read as G-code brings nothing up to date', () => {
  const b = board();
  b.send('G55', 'G1 X5 Y7 F700', 'M30', 'G99', '{"coor":null}');
  expect(b.read('ofs')).toMatchObject({ x: -4.978, y: -6.606 });
});
