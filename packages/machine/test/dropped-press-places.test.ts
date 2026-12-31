/** Every place that empties the queue, each with a press waiting: it is never written, and what it reserved is freed. */
import { expect, it } from 'vitest';
import { PHASE_2_RELEASE, withFlasher, withSettingsWrites } from '@synthetos/safety';
import { BOOT_LINE, type SessionIntent } from '../src/index.ts';
import { boardIn, gcode, lostRead } from './droppedPressHarness.ts';
import { EN_APPROVED, answers, connected, motionLines, num, OK, req } from './motionHarness.ts';
import { Driver, EN_READY_BANNER } from './sessionDriver.ts';

const UNEXPECTED = '{"r":{"bogus":1},"f":[3,0,10]}';
const DAMAGED = '{"r":{"sr":{"st';

function opened(expected: string | null = null): Driver {
  const d = new Driver({ release: PHASE_2_RELEASE, manifest: EN_APPROVED });
  d.open(expected);
  return d;
}

/** The line being written is on the wire, `count` answers after `d` was made. */
function after(d: Driver, count: number, patch: Record<string, string> = {}): Driver {
  let left = count;
  d.answer(answers(patch), () => left-- === 0);
  d.written();
  return d;
}

/** The last answer before `done`: one driver counts them, the next one stops ahead of it. */
function justBefore(make: () => Driver, done: (d: Driver) => boolean): Driver {
  const probe = make();
  const count = probe.answer(answers(), () => done(probe)).length;
  return after(make(), count - 1);
}

function reply(d: Driver): void {
  const token = d.state.expected.find((e) => !e.late)?.token as string;
  d.line(answers()[token] as string);
}

function acknowledging(): Driver {
  const d = connected();
  d.line(UNEXPECTED);
  d.intent({ intent: 'ackFault' });
  d.answer(answers());
  d.fire('verify');
  return d;
}

/** The first line was refused once and is on the wire again: from now on a damaged line is an answer, not old output. */
function repeated(): Driver {
  const d = after(opened(), 0);
  d.line('{"r":{"sr":null},"f":[3,100,10]}');
  d.written();
  return d;
}

function reading(): Driver {
  const d = connected();
  req(d, { intent: 'read', tokens: ['posx'] });
  d.written();
  return d;
}

it.each<[string, () => Driver, (d: Driver) => void]>([
  ['the first line of identification unanswered', () => after(opened(), 0), (d) => d.fire('answer')],
  ['the answer to its repeat damaged', repeated,(d) => d.line(DAMAGED)],
  ['it is answered as G-code', () => after(opened(), 0), (d) => d.line(OK)],
  ['a probe answer damaged', () => after(opened(), 1), (d) => d.line(DAMAGED)],
  ['a probe answer damaged on a board that moves', () => after(opened(), 1), (d) => { d.state = { ...d.state, live: { ...d.state.live, vel: 5 } }; d.line(DAMAGED); }],
  ['a report of motion while identifying', () => after(opened(), 1), (d) => d.line('{"sr":{"stat":5,"vel":100}}')],
  ['a restart while identifying', () => after(opened(), 1), (d) => d.line(EN_READY_BANNER)],
  ['another board than the selected one', () => justBefore(() => opened('OTHER'), (d) => d.state.base === 'BLOCKED'), reply],
  ['a fault acknowledged', () => justBefore(acknowledging, (d) => d.state.base === 'IDENTIFYING'), reply],
  ['a fault', reading, (d) => d.line(UNEXPECTED)],
  ['the link lost', reading, (d) => d.feed({ type: 'linkLost', epoch: d.state.epoch, at: d.at })],
  ['a read unanswered', reading, (d) => d.fire('answer')],
])('%s', (_, make, event) => {
  const d = make();
  const from = d.effects.length;
  d.state = { ...d.state, live: { ...d.state.live, manualDirection: 'cw' },
    queue: [...d.state.queue, { token: 'gc', purpose: 'motion', line: 'M3 S800', intent: 'spindleOn', directionBefore: null }] };
  event(d);
  expect(d.state.queue.some((q) => q.line === 'M3 S800')).toBe(false);
  expect(d.state.writing?.line).not.toBe('M3 S800');
  expect(d.state.live.manualDirection).toBeUndefined();
  if (d.writing !== undefined) d.written();
  expect(motionLines(d, from)).toEqual([]);
});

const FLASH = withFlasher(withSettingsWrites(PHASE_2_RELEASE, 'staging'), 'staging');

it.each<[string, SessionIntent, readonly string[]]>([
  ['Spindle off', { intent: 'spindleOffNow' }, ['M5', 'M9']],
  ['mist on', { intent: 'spindleOn', output: 'mist' }, ['M7']],
])('%s during the bootloader gate: the entry is refused and the press goes out', (_, press, lines) => {
  const d = connected({}, { release: FLASH });
  expect(d.intent({ intent: 'flash' })).toEqual({ allowed: true });
  d.written();
  expect(d.intent(press)).toEqual({ allowed: true });
  d.line(num('stat', 1));
  d.answer(answers({ stat: num('stat', 1) }));
  expect(d.lines()).not.toContain(BOOT_LINE);
  expect(motionLines(d)).toEqual(lines);
  expect(d.state.bootEntry).toBeNull();
  expect(d.state.notices.bootRefused).toBe('something else is in progress: a move, a job or a settings write');
});

it('the Probe Z settings Run reads by itself after connecting are no press: the entry goes on', () => {
  // Recovery of a marked board asks for the bootloader as soon as the board is identified, ahead of these reads.
  const d = connected({}, { release: FLASH });
  d.state = { ...d.state, queue: [{ token: 'prbp', purpose: 'probeZ' }, { token: 'zjh', purpose: 'probeZ' }] };
  expect(d.intent({ intent: 'flash' })).toEqual({ allowed: true });
  d.answer(answers({ stat: num('stat', 1) }), (token) => token === 'boot' || d.state.bootEntry === null);
  expect(d.state.notices.bootRefused).toBeUndefined();
  expect(d.lines()).toContain(BOOT_LINE);
});

it('the bootloader gate whose read is lost behind another: refused, and the entry can be asked for again', () => {
  const d = connected({}, { release: FLASH });
  d.intent({ intent: 'flash' });
  d.written();
  d.fire('answer');
  expect(d.state.bootEntry).toBeNull();
  expect(d.state.notices.bootRefused).toBe('the board did not answer the stat read in time');
  expect(d.lines()).not.toContain(BOOT_LINE);
});

it('whoever waits for Spindle off gets false when its lines are dropped', async () => {
  const h = await boardIn('');
  await lostRead(h);
  let result: unknown = 'none';
  void h.session.stopWritten('spindleOffNow').then((r) => { result = r; });
  h.endpoint.disconnect('the cable is pulled');
  await h.run(100);
  expect(result).toBe(false);
  expect(gcode(h)).toEqual([]);
});
