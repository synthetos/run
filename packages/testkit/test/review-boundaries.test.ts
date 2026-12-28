import { expect, it } from 'vitest';
import { ByteFaults } from '../src/faults.ts';
import { HostDelivery } from '../src/hostDelivery.ts';
import { Transcript } from '../src/transcript.ts';
import { Motion, zeroVec } from '../src/firmware/motion.ts';
import { enSim, tgSim, replies } from './helpers.ts';
import { drive, rig } from './xbootRig.ts';

it('re-arms an early bridge flush for at least one millisecond', () => {
  let now = 0;
  let fire = () => {};
  const delays: number[] = [];
  const clock = {
    now: () => now,
    setTimeout(fn: () => void, delay: number) {
      fire = fn;
      return delays.push(delay);
    },
    clearTimeout() {},
  };
  const faults = new ByteFaults({ faults: [] }, 'toHost', { chance: () => false, int: () => 0 });
  const delivery = new HostDelivery({ clock, transcript: new Transcript(), connected: true, disconnect() {} }, faults, 0, 0);
  const received: number[] = [];
  delivery.onHostData(chunk => received.push(...chunk));
  delivery.queue(65, 1.25);
  now = 1;
  fire();
  expect(received).toEqual([]);
  expect(delays).toEqual([1.25, 1]);
  now = 2;
  fire();
  expect(received).toEqual([65]);
});

it('drops the old settings on app start after simulated chip erase and application replacement', async () => {
  const { clock, client, endpoint, board, link } = rig({ start: 'bootloader', eeprom: { __layout: 10002, xvm: 600 } });
  const image = board.memory.slice();
  await drive(clock, client.enter(2000));
  endpoint.hostWrite(Uint8Array.of(0x65));
  await drive(clock, link.read(1, 500));
  expect(board.eeprom['xvm']).toBe(600);
  board.memory.set(image);
  endpoint.hostWrite(Uint8Array.of(0x45));
  clock.advance(100);
  expect(board.state).toBe('app');
  expect(board.eeprom).not.toHaveProperty('xvm', 600);
});

it('shortens deceleration when a hold starts with only 0.25 mm left', () => {
  const held: number[] = [];
  const motion = new Motion(3, {
    earliestStart: (_block, t) => t,
    onStart() {}, onFree() {}, inhibited: () => false,
    onHoldReached: t => held.push(t),
  }, false);
  motion.push({ kind: 'move', line: 1, feed: 600, path: { kind: 'line', from: zeroVec(), to: [1, 0, 0, 0, 0, 0], length: 1 } });
  motion.advance(75);
  expect(motion.startHold(75, 100)).toBe('decel');
  motion.advance(124);
  expect(held).toEqual([]);
  motion.advance(125);
  expect(held).toEqual([125]);
  expect(motion.position(125)[0]).toBe(1);
});

it('clears the job flag on a queue flush', () => {
  const sim = enSim({ jobFlag: true });
  sim.host.sendLine('{"rt":{"job":1}}');
  sim.clock.advance(30);
  expect(sim.device.jobFlag).toBe(1);
  sim.host.sendLine('G1 X10 F600');
  sim.clock.advance(50);
  sim.host.sendLine('!');
  sim.clock.advance(500);
  sim.host.sendLine('%');
  sim.clock.advance(30);
  expect(sim.device.jobFlag).toBe(0);
});

it.each([203, 204])('440.21 sends XOFF only above 203.2 buffered bytes (%i)', count => {
  const sim = tgSim();
  for (let i = 0; i < count; i++) sim.device.receive(65, false);
  sim.clock.advance(5);
  expect(sim.host.flow.map(x => x.signal).filter(s => s === 'xoff')).toEqual(count === 204 ? ['xoff'] : []);
});

it('schedules the boot request five milliseconds after dispatch', () => {
  const times: number[] = [];
  const sim = enSim({ onBootRequest: () => times.push(sim.clock.now()) });
  for (const b of new TextEncoder().encode('{"boot":1}\n')) sim.device.receive(b, false);
  sim.clock.advance(4.99);
  expect(times).toEqual([]);
  sim.clock.advance(0.01);
  expect(times).toEqual([5]);
  expect(replies(sim.host.take())[0]?.f[1]).toBe(0);
});

it.each(['%', '~'])('a leading tab keeps %s at the realtime boundary', command => {
  const sim = enSim();
  sim.device.receive(9, false);
  expect(sim.device.snapshot().rxCount).toBe(1);
  sim.device.receive(command.charCodeAt(0), false);
  expect(sim.device.snapshot().rxCount).toBe(1);
});

it('refuses exactly the configured block and leaves its address unchanged', async () => {
  const { clock, client, endpoint, link, board } = rig({ start: 'bootloader', faults: { refuseBlockLoadFrom: 2 } });
  await drive(clock, client.enter(2000));
  for (const reply of [0x0d, 0x3f]) {
    endpoint.hostWrite(Uint8Array.of(0x42, 0, 2, 0x45, 0x12, 0x34));
    expect([...await drive(clock, link.read(1, 500))]).toEqual([reply]);
    expect(board.xboot.address).toBe(2);
  }
});
