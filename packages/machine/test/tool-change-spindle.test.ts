/**
 * Resume at a tool change says "spindle on" whenever the spindle turns on after the press, by Run or by the file (C35).
 * The file may move first: the job view says so (`spindleFollows`), up to the next stop. It is for the button alone;
 * whether Run starts the spindle stays with `restartsSpindle`.
 */
import { expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const change = (h: Harness) => h.session.snapshot.job?.toolChange;
const atChange = (h: Harness) => runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange');

async function stopped(lines: readonly string[], breakpoints: readonly number[] = []): Promise<Harness> {
  const h = await jobHarness();
  await start(h, ['G21 G90', ...lines].join('\n'), breakpoints);
  expect(await atChange(h)).toBe(true);
  return h;
}

it.each([
  ['after a move', ['T1 M6', 'G0 X1', 'S12000 M3', 'G1 X2 F600', 'M5', 'M30'], true],
  ['after many moves, as M4', ['T1 M6', 'G0 X1', 'G0 Y1', 'G0 X0', 'M4 S900', 'G1 X2 F600', 'M5', 'M30'], true],
  ['before it moves', ['T1 M6', 'M3 S12000', 'G1 X2 F600', 'M5', 'M30'], true],
  ['on the line of the change', ['T1 M6 M3 S500', 'G1 X2 F600', 'M5', 'M30'], true],
  ['on the line of a program stop', ['T1 M6', 'G0 X1', 'M0 M3 S500', 'G1 X2 F600', 'M5', 'M30'], true],
  ['only after the next tool change', ['T1 M6', 'G0 X1', 'T2 M6', 'M3 S500', 'G1 X2 F600', 'M5', 'M30'], false],
  ['only on the line of the next tool change', ['T1 M6', 'G0 X1', 'T2 M6 M3 S500', 'G1 X2 F600', 'M5', 'M30'], false],
  ['only after a program stop', ['T1 M6', 'G0 X1', 'M0', 'M3 S500', 'G1 X2 F600', 'M5', 'M30'], false],
  ['never', ['T1 M6', 'G0 X1', 'M5', 'M30'], false],
] as const)('the file turns the spindle on %s', async (_, lines, follows) => {
  const h = await stopped(lines);
  expect(change(h)?.spindleFollows).toBe(follows ? true : undefined);
  const from = writes(h).length;
  expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
  await runUntil(h, () => h.session.snapshot.job?.phase !== 'resuming' && ['toolChange', 'programStop', 'done'].includes(h.session.snapshot.job?.phase ?? ''), 60_000);
  // What the button says is what the board got before the job stopped again or ended.
  expect(writes(h).slice(from).some((line) => /^N.*\bM[34]\b/.test(line))).toBe(follows);
});

it('a breakpoint before the M3 is a stop too, and can be set or taken away while the job waits', async () => {
  // Line 5 is the M3. Line 3 is a comment: nothing stops there.
  const h = await stopped(['T1 M6', '(way in)', 'G0 X1', 'M3 S500', 'G1 X2 F600', 'M5', 'M30'], [4]);
  const set = (...lines: number[]) => { h.session.setBreakpoints(lines); return change(h)?.spindleFollows; };
  expect(change(h)?.spindleFollows).toBeUndefined();
  expect(set()).toBe(true);
  expect(set(5)).toBeUndefined();
  expect(set(3)).toBe(true);
  expect(set(1, 2, 6)).toBe(true);
});

it('Run still starts the spindle itself only when the file does not before it moves', async () => {
  const h = await stopped(['M3 S9000', 'G1 X5 F600', 'T2 M6', 'G0 X1', 'M3 S12000', 'G1 X2 F600', 'M5', 'M30']);
  expect(change(h)).toMatchObject({ spindle: 'cw', restartsSpindle: false, spindleFollows: true });
  expect(h.session.request({ intent: 'resume' })).toMatchObject({ allowed: false });
  const from = writes(h).length;
  expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
  await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 60_000);
  expect(writes(h).slice(from).filter((line) => /\bM3\b/.test(line))).toEqual(['M3 S9000', expect.stringMatching(/^N\d+ M3 S12000$/)]);
});
