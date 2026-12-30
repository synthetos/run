import { expect, it } from 'vitest';
import { Timeline } from './support/timeline.ts';
import { SimMachine } from './support/simMachine.ts';

// Model-only counterexamples. No production grant or timing code is linked.
function renderAge(conservative: boolean, delay: number) {
  const sim = new Timeline(713);
  sim.skew('display', -1000);
  const sent = sim.now('display');
  const report = sim.wall('pc');
  let displayed = 0;
  sim.stall('display', true);
  sim.complete('relay', 'display', 1, () => {
    const elapsed = sim.now('display') - sent;
    displayed = conservative ? Math.ceil((elapsed + 1) * 1000 / 999) : elapsed;
  });
  sim.advance(delay);
  sim.stall('display', false);
  sim.advance(0);
  return displayed - (sim.wall('pc') - report);
}

it('P16 includes display scheduling, slow clocks and integer quantization', () => {
  for (const delay of [1, 251, 999, 1000, 1999, 9999]) {
    expect(renderAge(false, delay)).toBeLessThan(0);
    expect(renderAge(true, delay)).toBeGreaterThanOrEqual(0);
  }
});

function queued(includePending: boolean, seed: number) {
  const sim = new Timeline(seed);
  const board = new SimMachine(sim, 'board', 50, 4);
  // At 500 mm/min, four 150 ms pieces total 5,000 micrometres.
  let pending = 0;
  const offer = () => {
    if (board.depth + (includePending ? pending : 0) >= 4) return;
    pending++;
    board.write('authority', { um: 1250, ms: 150 }, () => { pending--; });
  };
  board.freezeWrites(true);
  for (let i = 0; i < 5; i++) offer();
  sim.kill('authority');
  board.freezeWrites(false);
  sim.advance(1100);
  return board.travel;
}

it('P10 includes serial writes still pending when the authority dies', () => {
  expect(queued(false, 713)).toBe(6250);
  for (let seed = 0; seed < 64; seed++) expect(queued(true, seed)).toBe(5000);
});

function admitted(fenced: boolean, change: 'arm' | 'path' | 'clock' | 'none') {
  const sim = new Timeline(713);
  let generation = 1;
  const issued = generation;
  const wall = sim.wall('gate');
  const mono = sim.now('gate');
  let accepted = false;
  sim.complete('open', 'gate', 10, () => {
    const age = sim.now('gate') - mono;
    if (Math.abs(sim.wall('gate') - wall - age) > 200) generation++;
    accepted = age <= 100 && (!fenced || issued === generation);
  });
  if (change === 'clock') sim.adjustWall('gate', 201);
  if (change === 'arm' || change === 'path') generation++;
  sim.advance(10);
  return accepted;
}

it('P27 a delayed completion cannot use an old grant even when age is small', () => {
  expect(admitted(true, 'none')).toBe(true);
  for (const change of ['arm', 'path', 'clock'] as const) {
    expect(admitted(false, change)).toBe(true);
    expect(admitted(true, change)).toBe(false);
  }
});
