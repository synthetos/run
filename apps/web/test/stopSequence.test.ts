import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { STOP_TEXT } from '@synthetos/safety';
import { StopControls } from '../src/live/stopControls.ts';
import type { StopOutcome } from '../src/live/tabStop.ts';
import { outcomeText } from '../src/workspace/MachineStrip.ts';
import { snap } from './jobFixtures.ts';

const a = 'synthetos-machine:A';
const b = 'synthetos-machine:B';
const running = { machineClass: 'running', vel: 500, hold: 0, mpo: {}, pos: {} };
const idle = { ...running, machineClass: 'idle', vel: 0 };
const held = { ...idle, machineClass: 'held', hold: 6 };
const state = (base: string, live = idle) => snap({ base, live, fullStop: true, identity: { id: 'A' }, job: null });
const stopped = state('IDLE_HOMED');
const yes = (machine: string) => ({ machine, delivered: true, accepted: true });

function setup() {
  const replies: ((outcome: StopOutcome) => void)[] = [];
  const c = new StopControls({
    broadcast: () => new Promise(resolve => replies.push(resolve)),
    pauseOwnWorker: vi.fn(), stopJobOwnWorker: vi.fn(),
    timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id as ReturnType<typeof setTimeout>) },
  });
  c.setLive(true);
  c.setRole({ held: [b], own: [a], observing: false, released: [] });
  c.setSnapshot(stopped);
  const reply = async (i: number, machines = [yes(a)]) => {
    replies[i]!({ kind: 'delivered', action: 'pause', machines });
    await Promise.resolve();
  };
  return { c, reply, replies };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it.each([100, 2100])('keeps the Pause clock and warning across Stop job at %i ms', ms => {
  const { c } = setup();
  c.setSnapshot(state('RUNNING', running));
  c.pause();
  vi.advanceTimersByTime(ms);
  c.stopJob();
  c.setSnapshot(state('STOPPING_JOB', running));
  vi.advanceTimersByTime(Math.max(0, 2000 - ms));
  expect(c.view.value.band).toBe('pause-no-answer');
  c.pause();
  expect(c.view.value.band).toBe('pause-no-answer');
  c.setSnapshot(state('STOPPING_JOB', held));
  expect(c.view.value.band).toBe('held');
  c.setSnapshot(stopped);
  expect(c.view.value).toMatchObject({ prominent: false, band: null });
});

it('goes quiet at rest even without an intermediate held report', () => {
  const { c } = setup();
  c.setSnapshot(state('RUNNING', running));
  c.pause();
  c.stopJob();
  c.setSnapshot(state('STOPPING_JOB', running));
  c.setSnapshot(stopped);
  vi.advanceTimersByTime(5000);
  expect(c.view.value).toMatchObject({ prominent: false, band: null });
});

it.each(['before', 'during', 'late'])('retires a successful idle Pause %s a full stop', async when => {
  const { c, reply } = setup();
  if (when === 'before') {
    c.pause();
    await reply(0);
    c.stopJob();
    expect(c.view.value.outcome).toBeNull();
  }
  c.setSnapshot(state('STOPPING_JOB'));
  if (when !== 'before') {
    c.pause();
    if (when === 'during') await reply(0);
    expect(c.view.value.band).toBeNull();
  }
  c.setSnapshot(stopped);
  if (when === 'late') await reply(0);
  expect(c.view.value).toMatchObject({ outcome: null, band: null });
});

it.each(['before', 'after'])('keeps the other board’s delivery %s the local stop', async when => {
  const { c, reply } = setup();
  c.pause();
  if (when === 'before') await reply(0, [yes(a), yes(b)]);
  c.setSnapshot(state('STOPPING_JOB'));
  c.setSnapshot(stopped);
  if (when === 'after') await reply(0, [yes(a), yes(b)]);
  expect(outcomeText(c.view.value, true)?.text).toBe('Pause went out to B');
});

it('keeps a missing delivery through the stop and beyond the success timer', async () => {
  const { c, replies } = setup();
  c.pause();
  c.setSnapshot(state('STOPPING_JOB'));
  replies[0]!({ kind: 'not-delivered', action: 'pause', machines: [yes(a), { machine: b, delivered: false, accepted: false }] });
  await Promise.resolve();
  c.setSnapshot(stopped);
  vi.advanceTimersByTime(6000);
  expect(outcomeText(c.view.value)?.text).toBe(STOP_TEXT.notDelivered + ' (B)');
});
