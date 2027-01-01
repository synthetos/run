/**
 * An M9 of Run's that was lost before the job: when a job line settles it, and when not. The board prints the last line
 * it has read while motion is stopped (MW-7), and M7 turns only mist, M8 only flood (MW-8).
 */
import { expect, it } from 'vitest';
import { snapshotOf } from '../src/index.ts';
import { OUTPUTS_MAY_BE_ON } from '../src/session/outputsDropped.ts';
import { loseOne } from './droppedPressHarness.ts';
import { EN_APPROVED, jobHarness, JOBS_RELEASE, runUntil, start } from './jobHarness.ts';
import { Driver } from './sessionDriver.ts';
import type { Harness } from './sessionHarness.ts';

const words = (h: Harness) => h.session.snapshot.outputsMayBeOn;
const phase = (h: Harness) => h.session.state.job?.phase;
const until = (h: Harness, name: string) => runUntil(h, () => phase(h) === name, 30_000);

/** `on` is turned on, and the M9 of Coolant off does not reach the board. */
async function owing(on: 'flood' | 'mist'): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  expect(h.session.request({ intent: 'spindleOn', output: on })).toEqual({ allowed: true });
  await h.run(1000);
  loseOne(h, (line) => line === 'M9');
  expect(h.session.request({ intent: 'spindleOffNow', outputs: 'coolant' })).toEqual({ allowed: true });
  await h.run(3000);
  expect(h.session.state.offOwed).toEqual(['M9']);
  return h;
}

/** The running job's state, to be fed the board's reports one by one. */
function reports(h: Harness): (fields: object) => string | undefined {
  const d = new Driver({ release: JOBS_RELEASE, manifest: EN_APPROVED });
  d.state = h.session.state;
  return (fields) => {
    d.line(JSON.stringify({ sr: fields }));
    return snapshotOf(d.state).outputsMayBeOn;
  };
}

it('a line reported while motion is stopped settles nothing; the next one in a move settles all that is passed', async () => {
  const h = await owing('flood');
  await start(h, ['G21 G90', 'G4 P3', 'M9', 'G1 X5 F600', 'G1 X1', 'M30'].join('\n'));
  await h.run(1000);
  const report = reports(h);
  expect(report({ line: 5, vel: 0 })).toBe(OUTPUTS_MAY_BE_ON);
  expect(report({ line: 4, vel: 600 })).toBeUndefined();
});

it.each([
  [['G4 P2', 'M9', 'G4 P2', 'M30'], undefined, 'Job finished: spindle and coolant commanded off.'],
  [['G4 P2', 'M9', 'G4 P2'], undefined, 'Job finished: coolant off (commanded).'],
  [['G4 P2', 'M5', 'G4 P2'], OUTPUTS_MAY_BE_ON, 'Job finished: spindle off (commanded).'],
])('a file without a move, %j: the sentence stays to the end, then %s', async (body, after, message) => {
  const h = await owing('flood');
  await start(h, ['G21 G90', ...body].join('\n'));
  let silent = 0;
  expect(await runUntil(h, () => {
    if (phase(h) !== 'done' && words(h) === undefined) silent += 1;
    return phase(h) === 'done';
  }, 30_000)).toBe(true);
  expect(silent).toBe(0);
  expect(words(h)).toBe(after);
  expect(h.session.snapshot.job?.message).toBe(message);
});

it.each([
  ['flood', 'M7', { flood: true, mist: true }],
  ['mist', 'M8', { flood: true, mist: true }],
] as const)('%s left on and a file with %s alone: the sentence stays, also at M0', async (on, word, coolant) => {
  const h = await owing(on);
  await start(h, ['G21 G90', 'G1 X3 F600', word, 'G1 X5', 'G1 X1', 'M0', 'G1 X3', 'M30'].join('\n'));
  expect(await until(h, 'programStop')).toBe(true);
  await h.run(1000);
  expect(h.device.snapshot().coolant).toEqual(coolant);
  expect(words(h)).toBe(OUTPUTS_MAY_BE_ON);
  // M30 turns both off.
  expect(await h.session.resumeChecked({ intent: 'resume' })).toEqual({ allowed: true });
  expect(await until(h, 'done')).toBe(true);
  expect(words(h)).toBeUndefined();
});

it.each([
  ['flood', 'M7', 'cof'],
  ['mist', 'M8', 'com'],
] as const)('%s left on and a file with %s: the sentence goes once the board reports %s 0', async (on, word, leaf) => {
  const h = await owing(on);
  await start(h, ['G21 G90', 'G1 X3 F600', word, 'G1 X9', 'G1 X1', 'M30'].join('\n'));
  expect(await runUntil(h, () => (h.session.state.job?.reportedLine ?? 0) === 4, 20_000)).toBe(true);
  expect(words(h)).toBe(OUTPUTS_MAY_BE_ON);
  expect(reports(h)({ line: 4, vel: 600, [leaf]: 0 })).toBeUndefined();
});

it.each([
  ['flood', ['M8']], ['mist', ['M7']], ['flood', ['M7', 'M8']],
] as const)('%s left on and a file with %j: the file decides both, so nothing is left to say', async (on, body) => {
  const h = await owing(on);
  await start(h, ['G21 G90', 'G1 X3 F600', ...body, 'G1 X9', 'G1 X1', 'M0', 'M30'].join('\n'));
  expect(await until(h, 'programStop')).toBe(true);
  expect(words(h)).toBeUndefined();
});
