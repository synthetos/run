import { expect, it } from 'vitest';
import { Timeline } from './support/timeline.ts';
import { Link } from './support/link.ts';
import { scenario } from './support/scenario.ts';

it('pauses clocks independently while the controller keeps advancing', () => {
  const sim = new Timeline(3);
  const events: string[] = [];
  const clocks = ['authority', 'ui', 'direct', 'fallback', 'phone', 'relay', 'controller'];
  const start = Object.fromEntries(clocks.map(name => [name, sim.now(name)]));
  for (const clock of clocks) sim.after(clock, 7, () => events.push(clock));
  for (const clock of clocks.slice(0, -1)) sim.pause(clock);
  sim.advance(10);
  expect(events).toEqual(['controller']);
  expect(sim.now('controller')).toBe(Number(start['controller']) + 10);
  expect(sim.now('ui')).toBe(start['ui']);
  sim.resume('authority');
  sim.advance(6);
  expect(events).toHaveLength(1);
  sim.advance(1);
  expect(events).toEqual(['controller', 'authority']);
  expect(sim.now('authority')).toBe(Number(start['authority']) + 7);
  expect(sim.now('relay')).toBe(start['relay']);
});

it('models a stalled event loop independently from a frozen clock', () => {
  const sim = new Timeline(4);
  const events: number[] = [];
  const start = sim.now('phone');
  sim.after('phone', 5, () => events.push(sim.now('phone') - start));
  sim.stall('phone', true);
  sim.advance(1000);
  expect(events).toEqual([]);
  sim.stall('phone', false);
  sim.advance(0);
  expect(events).toEqual([1000]);
});

it('can step between simultaneous events, cancel, and replay a tie in either order', () => {
  function race(order: 'first' | 'last' | 'seeded', seed = 42) {
    const sim = new Timeline(seed, order);
    const events: number[] = [];
    const cancel = sim.after('authority', 1, () => events.push(-1));
    cancel();
    sim.after('relay', 2, () => events.push(1));
    sim.after('direct', 2, () => events.push(2));
    expect(sim.step()).toBe(true);
    expect(events).toHaveLength(1);
    expect(sim.step()).toBe(true);
    expect(sim.step()).toBe(false);
    return events;
  }
  expect(race('first')).toEqual([1, 2]);
  expect(race('last')).toEqual([2, 1]);
  expect(race('seeded')).toEqual(race('seeded'));
  expect(new Set([1, 2, 3, 4, 5, 6].map(seed => race('seeded', seed).join()))).toHaveLength(2);
});

it('reorders, drops, corrupts and duplicates independent packet snapshots', () => {
  const sim = new Timeline(99);
  const seen: number[] = [];
  const link = new Link(sim, 'direct', 'authority', data => {
    seen.push(data[0] ?? -1);
    data.fill(0);
  });
  const source = Uint8Array.of(10);
  link.send(source, { delay: 15 });
  source[0] = 12;
  link.send(source, { delay: 5, duplicateAfter: 5, flipBit: 0 });
  link.send(source, { drop: true });
  source.fill(0);
  sim.advance(5);
  expect(seen).toEqual([13]);
  sim.advance(10);
  expect(seen).toEqual([13, 13, 10]);
});

it('preserves an already queued dispatch across a cut between equal-deadline events', () => {
  const sim = new Timeline(1, 'first');
  const seen: number[] = [];
  const link = new Link(sim, 'relay', 'phone', packet => seen.push(packet.length));
  link.send(Uint8Array.of(1));
  sim.step();
  link.partition(true);
  link.send(Uint8Array.of(2));
  link.partition(false);
  sim.advance(0);
  expect(seen).toEqual([1]);
  seen.length = 0;
  sim.pause('relay');
  link.send(Uint8Array.of(3));
  sim.advance(10);
  sim.resume('relay');
  sim.pause('phone');
  sim.advance(10);
  expect(seen).toEqual([]);
  sim.resume('phone');
  sim.advance(0);
  expect(seen).toEqual([1]);
});

it('preserves timer order on wake and drops traffic cut in transit', () => {
  const sim = new Timeline(1, 'last');
  const seen: string[] = [];
  const link = new Link(sim, 'path', 'ui', () => seen.push('packet'));
  sim.after('ui', 1, () => seen.push('first'));
  sim.after('ui', 3, () => seen.push('last'));
  link.send(Uint8Array.of(1), { delay: 2 });
  sim.stall('ui', true);
  link.partition(true);
  link.partition(false);
  sim.advance(10);
  sim.stall('ui', false);
  sim.advance(0);
  expect(seen).toEqual(['first', 'last']);
});

it('holds in-flight and newly sent packets through a partition and releases them late in order', () => {
  const sim = new Timeline(7, 'last');
  const seen: number[] = [];
  const link = new Link(sim, 'relay', 'pc', bytes => seen.push(...bytes));
  link.send(Uint8Array.of(1), { delay: 20 });
  link.partition(true, 'hold');
  link.send(Uint8Array.of(2));
  sim.advance(500);
  expect(seen).toEqual([]);
  link.partition(false);
  sim.advance(0);
  expect(seen).toEqual([1, 2]);
});

it('serializes a flooded reliable stream while a separate stop path stays free', () => {
  const sim = new Timeline(3, 'last');
  const seen: number[] = [];
  const relay = new Link(sim, { name: 'relay', bytesPerMs: 2 }, 'pc', b => seen.push(b.length));
  const direct = new Link(sim, 'direct', 'pc', () => seen.push(-1));
  relay.send(new Uint8Array(100), { delay: 15 });
  relay.send(new Uint8Array(20));
  relay.send(Uint8Array.of(1));
  direct.send(Uint8Array.of(1));
  sim.advance(64);
  expect(seen).toEqual([-1]);
  sim.advance(1);
  expect(seen).toEqual([-1, 100, 20, 1]);
  relay.send(new Uint8Array(5));
  sim.advance(2);
  expect(seen).toHaveLength(4);
  sim.advance(1);
  expect(seen.at(-1)).toBe(5);
  expect(() => new Link(sim, { name: 'bad', bytesPerMs: 0 }, 'pc', () => {})).toThrow(RangeError);
  expect(() => relay.send(Uint8Array.of(1), { delay: -1 })).toThrow(RangeError);
});

it('separates seeded clock origins, drift, timer rates and forward jumps', () => {
  const sim = new Timeline(7);
  const pc = sim.now('pc');
  const phone = sim.now('phone');
  expect(pc).not.toBe(phone);
  expect(new Timeline(7).now('phone')).toBe(phone);
  expect(new Timeline(8).now('pc')).not.toBe(pc);
  sim.skew('phone', 1000);
  sim.skew('pc', -1000);
  const events: string[] = [];
  sim.after('phone', 1001, () => events.push('phone'));
  sim.after('pc', 1001, () => events.push('pc'));
  sim.advance(1000);
  expect(sim.now('phone') - phone).toBe(1001);
  expect(sim.now('pc') - pc).toBe(999);
  expect(events).toEqual(['phone']);
  sim.jump('pc', 200);
  sim.advance(0);
  expect(events).toEqual(['phone', 'pc']);
  expect(() => sim.skew('phone', -1000000)).toThrow(RangeError);
  expect(() => sim.jump('pc', -1)).toThrow(RangeError);
});

it('batches timers at aligned wakeups without delaying packet dispatch', () => {
  const sim = new Timeline(11);
  const events: number[] = [];
  const record = () => events.push(sim.now('pc'));
  const start = sim.now('pc');
  const boundary = Math.ceil((start + 5) / 1000) * 1000;
  sim.after('pc', 5, record);
  sim.align('pc', 1000);
  sim.after('pc', 5, record);
  new Link(sim, 'relay', 'pc', record).send(Uint8Array.of(1), { delay: 2 });
  sim.advance(boundary - start - 1);
  expect(events).toEqual([start + 2]);
  sim.advance(1);
  expect(events).toEqual([start + 2, boundary, boundary]);
  sim.align('pc', 0);
  sim.after('pc', 1, record);
  sim.advance(1);
  expect(events.at(-1)).toBe(boundary + 1);
});

it('explores both orders of an overdue lease and a queued packet reproducibly', () => {
  function wake(seed: number) {
    const sim = new Timeline(seed);
    const events: string[] = [];
    sim.stall('pc', true);
    sim.after('pc', 1, () => events.push('timer'));
    new Link(sim, 'wire', 'pc', () => events.push('packet')).send(Uint8Array.of(1), { delay: 5 });
    sim.advance(100);
    sim.stall('pc', false);
    sim.advance(0);
    return events.join();
  }
  expect(wake(3)).toBe(wake(3));
  expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(wake))).toEqual(new Set(['timer,packet', 'packet,timer']));
});

it('injects a recorded frame and closes after queued messages, cancelling transit', () => {
  const sim = new Timeline(1, 'last');
  const seen: number[] = [];
  const hop = new Link(sim, 'path', 'pc', packet => seen.push(...packet));
  sim.stall('pc', true);
  const recorded = Uint8Array.of(1, 2);
  hop.send(recorded, { truncateTo: 1 });
  sim.advance(0);
  hop.send(Uint8Array.of(3), { delay: 20 });
  hop.inject(recorded);
  recorded.fill(9);
  hop.close(() => seen.push(-1));
  hop.close(() => seen.push(-2));
  hop.inject(recorded);
  hop.send(recorded);
  sim.advance(50);
  expect(seen).toEqual([]);
  sim.stall('pc', false);
  sim.advance(0);
  expect(seen).toEqual([1, 1, 2, -1]);
});

it('minimises by invariant code across varying measurements and refuses unstable replay', () => {
  const run = () => scenario(11, ['arm', 'delay', 'send'], () => {
    const actions: string[] = [];
    return action => {
      actions.push(action);
      if (action === 'send') throw Object.assign(new Error('age ' + actions.length), {
        code: actions.includes('arm') ? 'expired' : 'unarmed',
      });
    };
  });
  expect(run).toThrow('expired seed=11 trace=["arm","send"]');
  let pass = 0;
  expect(() => scenario(7, ['x'], () => () => {
    if (++pass === 1) throw Object.assign(new Error(), { code: 'unstable' });
  })).toThrow(/not reproducible/);
  expect(() => scenario(1, ['x'], () => () => { throw new Error('uncoded'); })).toThrow('uncoded');
});

it('skips invalid reductions without hiding the original coded failure', () => {
  const run = () => scenario(9, ['open', 'noise', 'arm', 'send'], () => {
    let opened = false;
    let armed = false;
    return action => {
      if (action === 'open') opened = true;
      if (action === 'arm') {
        if (!opened) throw new TypeError('missing session');
        armed = true;
      }
      if (action === 'send' && armed) throw Object.assign(new Error(), { code: 'stale-hold' });
    };
  });
  expect(run).toThrow('stale-hold seed=9 trace=["open","arm","send"]');
});

it.each(['stall', 'align'])('keeps timers ordered by due time then registration under %s', mode => {
  for (let seed = 0; seed < 32; seed++) {
    const sim = new Timeline(seed);
    const seen: number[] = [];
    if (mode === 'stall') sim.stall('ui', true);
    else sim.align('ui', 1000);
    const delay = 1000 - sim.now('ui') % 1000;
    sim.after('ui', delay + 3, () => seen.push(3));
    sim.after('ui', delay + 1, () => seen.push(1));
    sim.after('ui', delay + 1, () => seen.push(2));
    sim.after('ui', delay + 2, () => seen.push(9), 'event');
    sim.advance(delay + 1000);
    sim.stall('ui', false);
    sim.advance(0);
    expect(seen.filter(n => n !== 9)).toEqual([1, 2, 3]);
  }
});

it('joins snapshots and splits one arrival into distinct receiver events', () => {
  const sim = new Timeline(5, 'last');
  const seen: number[][] = [];
  const link = new Link(sim, 'path', 'pc', bytes => seen.push([...bytes]));
  const suffix = Uint8Array.of(3, 4);
  link.send(Uint8Array.of(1, 2), { concat: suffix });
  suffix.fill(0);
  sim.advance(0);
  expect(seen).toEqual([[1, 2, 3, 4]]);
  link.send(Uint8Array.of(5, 6, 7), { splitAt: 1 });
  sim.step();
  sim.step();
  expect(seen.at(-1)).toEqual([5]);
  sim.advance(0);
  expect(seen.at(-1)).toEqual([6, 7]);
  expect(() => link.send(suffix, { splitAt: 0 })).toThrow(RangeError);
  expect(() => link.send(suffix, { splitAt: 2 })).toThrow(RangeError);
});

it('rejects invalid times, corruptions and runaway callbacks', () => {
  const sim = new Timeline(0);
  const link = new Link(sim, 'path', 'ui', () => {});
  expect(() => link.send(Uint8Array.of(1), { flipBit: 8 })).toThrow(RangeError);
  expect(() => link.send(Uint8Array.of(1), { truncateTo: 2 })).toThrow(RangeError);
  expect(() => link.send(Uint8Array.of(1), { duplicateAfter: -1 })).toThrow(RangeError);
  expect(() => sim.advance(-1)).toThrow(RangeError);
  expect(() => sim.after('ui', NaN, () => {})).toThrow(RangeError);
  const recur = () => { sim.after('ui', 0, recur); };
  recur();
  expect(() => sim.advance(0, 5)).toThrow(/event limit/);
});

it('reports a reproducible seed and a deletion-minimal trace of the same failure', () => {
  const run = () => scenario(73, ['noise', 'arm', 'gap', 'send', 'extra'], sim => {
    let armed = false;
    return action => {
      if (action === 'arm') armed = true;
      if (action === 'send') sim.after('authority', 0, () => {
        if (armed) throw Object.assign(new Error('armed'), { code: 'invariant' });
      });
      sim.advance(0);
    };
  });
  expect(run).toThrow('seed=73 trace=["arm","send"]');
  expect(run).toThrow('invariant');
  expect(() => scenario(1, ['ok'], () => () => {})).not.toThrow();
});
