/** What a job's own lines settle of an M5 or M9 that was lost before it, and what the job says about them at its end (MW-6). */
import type { SentLine } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import { commanded, noteCarriedOut } from '../src/session/jobCommanded.ts';
import type { OffLine } from '../src/session/liveState.ts';
import { oweOff } from '../src/session/outputsDropped.ts';
import type { JobState } from '../src/session/types.ts';
import { jobHarness, runUntil, start } from './jobHarness.ts';
import { ready, tx } from './jobLayerHarness.ts';

const lines = (...bodies: string[]) => bodies.map((body) => ({ body })) as unknown as readonly SentLine[];

it.each([
  ['M3 S1000', true, false], ['M4S1000', true, false], ['G1X5M5', true, false], ['M05', true, false],
  ['M7', false, true], ['M08', false, true], ['M9', false, true],
  ['M2', true, true], ['M30', true, true], ['M02', true, true],
  ['M0', false, false], ['M1', false, false], ['M6 T2', false, false], ['M60', false, false], ['G1 X30 F500', false, false],
])('%s commands the spindle %s and the coolant %s', (body, spindle, coolant) => {
  expect(commanded(lines(body))).toEqual({ spindle, coolant });
});

describe('lines the board has carried out', () => {
  const FILE = lines('G21', 'M5', 'G1 X5', 'M9', 'G1 X1');
  async function after(count: number, reportedLine: number | null, owed?: readonly OffLine[]) {
    const { t } = tx(await ready());
    if (owed !== undefined) oweOff(t, owed);
    noteCarriedOut(t, { lines: FILE, reportedLine } as unknown as JobState, count);
    return t.s.offOwed;
  }

  it('settle each output on its own, and only once they are behind the board', async () => {
    expect(await after(1, null, ['M5', 'M9'])).toEqual(['M5', 'M9']);
    expect(await after(2, 1, ['M5', 'M9'])).toEqual(['M9']);
    expect(await after(5, 2, ['M5', 'M9'])).toEqual([]);
    // A line passed while the board stood still was not looked at then: always from the first one.
    expect(await after(5, 3, ['M5', 'M9'])).toEqual([]);
    expect(await after(5, null)).toBeUndefined();
  });
});

it.each([
  [[], 'Job finished.'],
  [['M3 S1000', 'G1 X2', 'M5'], 'Job finished: spindle off (commanded).'],
  [['M8', 'G1 X2', 'M9'], 'Job finished: coolant off (commanded).'],
  [['M30'], 'Job finished: spindle and coolant commanded off.'],
])('a file with %j says at its end: %s', async (words, message) => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, ['G21 G90', 'G1 X1 F600', ...words].join('\n'));
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 20_000)).toBe(true);
  expect(h.session.snapshot.job?.message).toBe(message);
});

it('during the job the M3 settles the lost M5 when the board has passed it, not when it is answered', async () => {
  const h = await jobHarness({ rxm: 1 });
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  let lost = false;
  h.endpoint.hostWrite = (bytes) => { if (!lost && new TextDecoder().decode(bytes).trim() === 'M5') lost = true; else send(bytes); };
  expect(h.session.request({ intent: 'spindleOffNow', outputs: 'spindle' })).toEqual({ allowed: true });
  await h.run(3000);
  expect(h.session.state.offOwed).toEqual(['M5']);
  await start(h, ['G21 G90', 'G1 X5 F300', 'M3 S1000', 'G1 X1', 'M5', 'M30'].join('\n'));
  const at = () => h.session.state.job?.reportedLine ?? 0;
  expect(await runUntil(h, () => at() === 2, 20_000)).toBe(true);
  expect(h.session.state.job!.acked).toBeGreaterThan(2);
  expect(h.session.state.offOwed).toEqual(['M5']);
  expect(await runUntil(h, () => at() > 3, 20_000)).toBe(true);
  expect(h.session.state.job?.phase).not.toBe('done');
  expect(h.session.state.offOwed).toEqual([]);
});
