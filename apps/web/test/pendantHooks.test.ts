import { expect, it } from 'vitest';
import { Timeline } from './support/timeline.ts';
import { SimMachine } from './support/simMachine.ts';
import { SimShop } from './support/simShop.ts';
import { SimStore } from './support/simStore.ts';

it('executes pending writes after worker death without notifying it and measures partial travel', () => {
  const sim = new Timeline(3);
  const machine = new SimMachine(sim, 'A', 5, 2);
  const seen: boolean[] = [];
  machine.write('tab1', { um: 600, ms: 60 }, value => seen.push(value));
  sim.kill('tab1');
  sim.advance(35);
  expect(machine.position).toBe(300);
  expect(machine.travel).toBe(300);
  expect(machine.depth).toBe(1);
  sim.advance(100);
  expect(machine.position).toBe(600);
  expect(machine.depth).toBe(0);
  expect(seen).toEqual([]);
});

it('retains all five writes behind a two-slot planner after worker death', () => {
  const sim = new Timeline(9);
  const board = new SimMachine(sim, 'A', 1, 2);
  const replies: boolean[] = [];
  for (let i = 0; i < 5; i++) board.write('tab', { um: 100, ms: 50 }, ok => replies.push(ok));
  sim.advance(10);
  expect(replies).toEqual([true, true]);
  sim.kill('tab');
  sim.advance(300);
  expect(board.travel).toBe(500);
  expect(replies).toEqual([true, true]);
});

it('delays serial acceptance separately from completion and accounts for reversals and overflow', () => {
  const sim = new Timeline(4, 'last');
  const machine = new SimMachine(sim, 'A', 5, 2);
  const seen: boolean[] = [];
  const write = (um: number) => machine.write('tab', { um, ms: 50 }, ok => seen.push(ok));
  machine.freezeWrites(true);
  write(500);
  write(-200);
  write(800);
  sim.advance(100);
  expect(machine.depth).toBe(0);
  machine.freezeCompletions(true);
  machine.freezeWrites(false);
  sim.advance(15);
  expect(machine.depth).toBe(2);
  expect(seen).toEqual([]);
  sim.advance(150);
  expect(machine.position).toBe(1100);
  expect(machine.travel).toBe(1500);
  sim.stall('tab', true);
  machine.freezeCompletions(false);
  sim.advance(0);
  sim.stall('tab', false);
  sim.advance(0);
  expect(seen).toEqual([true, true, true]);
  write(-500);
  sim.advance(15);
  machine.halt(25);
  sim.advance(100);
  expect(machine.position).toBe(925);
  expect(machine.travel).toBe(1675);
  expect(() => machine.write('tab', { um: 1, ms: 0 }, () => {})).toThrow(RangeError);
});

it('a frozen stop cannot skip wire latency and brake travel is bounded by the remaining planner', () => {
  const sim = new Timeline(10);
  const board = new SimMachine(sim, 'A', 5, 2);
  const write = (um: number) => board.write('tab', { um, ms: 100 }, () => {});
  write(1000);
  write(1000);
  sim.advance(20);
  board.freezeWrites(true);
  board.halt(1000);
  sim.advance(10);
  expect(board.position).toBe(250);
  board.freezeWrites(false);
  sim.advance(4);
  expect(board.position).toBe(290);
  sim.advance(1);
  expect(board.position).toBe(1300);
  write(-100);
  sim.advance(10);
  board.halt(500);
  sim.advance(200);
  expect(board.position).toBe(1200);
  expect(board.travel).toBe(1400);
  expect(() => board.halt(-1)).toThrow(RangeError);
});

it('a halt follows the in-flight piece but precedes unsent pieces and leaves buffered work observable', () => {
  const sim = new Timeline(11);
  const board = new SimMachine(sim, 'A', 10, 1);
  for (const um of [100, 200, 300]) board.write('tab', { um, ms: 100 }, () => {});
  sim.advance(15);
  board.halt(5);
  sim.advance(15);
  expect(board.travel).toBe(25);
  sim.advance(300);
  expect(board.travel).toBe(525);
});

it('keeps the old or new snapshot across a storage crash and drops the dead callback', () => {
  const sim = new Timeline(5);
  const store = new SimStore(sim);
  expect(store.read()).toBeUndefined();
  const acks: string[] = [];
  const original = Uint8Array.of(1);
  store.save('first', original, () => acks.push('first'));
  original.fill(0);
  sim.advance(1);
  store.save('second', Uint8Array.of(2), () => acks.push('second'), 'before');
  sim.advance(1);
  expect(store.read()).toEqual(Uint8Array.of(1));
  store.save('third', Uint8Array.of(3), () => acks.push('third'), 'after');
  sim.advance(1);
  store.read()?.fill(0);
  expect(store.read()).toEqual(Uint8Array.of(3));
  expect(acks).toEqual(['first']);
});

it('races two delayed claims and rejects non-owner writes even on a retained board reference', () => {
  const sim = new Timeline(89);
  const shop = new SimShop(sim);
  const board = shop.machine('A');
  const results: boolean[] = [];
  const claim = (tab: string, delay: number) => shop.claim(tab, 'A', delay, ok => results.push(ok));
  const write = (tab: string) => board.write(tab, { um: 100, ms: 10 }, () => {});
  claim('two', 10);
  claim('one', 5);
  expect(shop.owner('A')).toBeUndefined();
  sim.advance(10);
  expect(results).toEqual([true, false]);
  expect(shop.owner('A')).toBe('one');
  expect(() => write('two')).toThrow(expect.objectContaining({ code: 'not-owner' }));
  write('one');
  shop.claim('one', 'B', 3, ok => results.push(ok));
  shop.crash('one');
  claim('two', 2);
  sim.advance(20);
  expect(shop.owner('B')).toBeUndefined();
  expect(shop.owner('A')).toBe('two');
  expect(() => write('one')).toThrow(expect.objectContaining({ code: 'not-owner' }));
  expect(board.travel).toBe(100);
  expect(board).not.toBe(shop.machine('B'));
  expect(results).toEqual([true, false, true]);
});

it('allows either simultaneous claimant to win and leaves the other tab’s machine alone', () => {
  const winners = new Set<string>();
  for (let seed = 0; seed < 32; seed++) {
    const sim = new Timeline(seed);
    const shop = new SimShop(sim);
    for (const tab of ['one', 'two']) shop.claim(tab, 'A', 1, ok => { if (ok) winners.add(tab); });
    shop.claim('other', 'B', 1, () => {});
    sim.advance(1);
    shop.crash('one');
    expect(shop.owner('B')).toBe('other');
  }
  expect(winners).toEqual(new Set(['one', 'two']));
});

it('exposes actual partial transfers until the caller cleans them up', () => {
  const shop = new SimShop(new Timeline(8));
  const labels = ['rt', 'cmd', 'bulk'] as const;
  for (const [index, fail] of labels.entries()) {
    const move = shop.transfer('one', fail);
    expect(() => labels.forEach(move)).toThrow(/transfer/);
    expect(shop.channels('one')).toEqual(labels.slice(0, index));
    shop.closeChannels('one');
  }
  labels.forEach(shop.transfer('one', null));
  expect(shop.channels('one')).toEqual(labels);
  shop.crash('one');
  expect(shop.channels('one')).toEqual([]);
  expect(() => shop.transfer('one', null)('rt')).toThrow(/transfer/);
});

it('distinguishes a null key read-back from eviction after a successful commit', () => {
  const sim = new Timeline(5);
  const store = new SimStore(sim);
  store.save('pc', Uint8Array.of(7), () => {});
  sim.advance(1);
  store.nullReadback(true);
  expect(store.read()).toBeNull();
  store.nullReadback(false);
  expect(store.read()).toEqual(Uint8Array.of(7));
  store.evict();
  expect(store.read()).toBeUndefined();
});

it('keeps fractional wall drift independent of step size, monotonic freezes and wall jumps', () => {
  const sim = new Timeline(45);
  const origin = sim.now('pc');
  sim.advance(10);
  sim.skewWall('pc', -1000);
  sim.skewWall('phone', 1000);
  sim.pause('pc');
  for (let i = 0; i < 1000; i++) sim.advance(1);
  expect(sim.wall('pc')).toBe(1009);
  expect(sim.wall('phone')).toBe(1011);
  expect(sim.now('pc')).toBe(origin + 10);
  sim.adjustWall('pc', -50);
  sim.skewWall('pc', 0);
  sim.advance(1000);
  expect(sim.wall('pc')).toBe(1959);
  expect(() => sim.skewWall('pc', -1000000)).toThrow(RangeError);
});

it('models wall adjustments independently of monotonic time on each endpoint', () => {
  const sim = new Timeline(45);
  const origin = sim.now('pc');
  sim.pause('pc');
  sim.advance(100);
  expect(sim.wall('pc')).toBe(100);
  expect(sim.now('pc')).toBe(origin);
  sim.adjustWall('pc', -250);
  expect(sim.wall('pc')).toBe(-150);
  expect(sim.wall('phone')).toBe(100);
  sim.jump('pc', 500);
  expect(sim.wall('pc')).toBe(-150);
  expect(sim.now('pc')).toBe(origin + 500);
  expect(() => sim.adjustWall('pc', NaN)).toThrow(RangeError);
});

it('drops queued and future worker callbacks after death, including delayed crypto', () => {
  const sim = new Timeline(3);
  const seen: string[] = [];
  sim.after('worker', 5, () => seen.push('timer'));
  sim.complete('crypto', 'worker', 2, () => seen.push('first'));
  sim.complete('crypto', 'worker', 50, () => seen.push('late'));
  sim.advance(2);
  sim.complete('crypto', 'worker', 1, () => seen.push('posted'));
  sim.step();
  sim.kill('worker');
  expect(() => sim.after('worker', 0, () => seen.push('new'))).toThrow(/dead clock/);
  sim.advance(100);
  expect(seen).toEqual(['first']);
});
