/**
 * A file that sets Z itself after a tool change (SAFETY H74): G43.1 or G49 with another tool length, or a G10 that
 * writes the offset. A zero made there would hold only up to that line, so it is refused, and the job can go on with
 * the values of the file. What leaves the depth as it was takes a zero, and the board cuts 1 mm below the touch.
 */
import { describe, expect, it } from 'vitest';
import { onJobResume, type JobLayerTx } from '../src/session/job.ts';
import { DEFAULT_TIMINGS, type JobState } from '../src/session/types.ts';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const CUT = ['G0 X2 Y2', 'G0 Z1', 'G1 Z-1 F300', 'G0 Z1'];
const file = (before: readonly string[], after: readonly string[]) => ['G21 G90', ...before, 'T1 M6', 'S1000 M3', ...after, 'M5', 'M30'].join('\n');
const at = (h: Harness, axis: number) => h.device.snapshot().position[axis] as number;

/** At the tool change, G54 Z is machine -10; the new tool touches the work at -5. */
async function touching(text: string, board: readonly string[], jog = 5): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 Z-10', ...board]) for (const byte of new TextEncoder().encode(`${line}\n`)) h.device.receive(byte, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  await start(h, text);
  expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 30_000)).toBe(true);
  await h.run(1000);
  expect(h.session.request({ intent: 'jog', axes: { z: -1 }, distanceMm: jog, feed: 300 })).toEqual({ allowed: true });
  await h.run(4000);
  return h;
}

/** The same, and Z is zeroed there. */
async function zeroed(text: string, board: readonly string[]): Promise<Harness> {
  const h = await touching(text, board);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(3000);
  expect([at(h, 2), h.session.state.notices.change?.kind]).toEqual([-5, 'done']);
  return h;
}

async function resumed(h: Harness): Promise<unknown> {
  const answer = h.session.resumeChecked({ intent: 'resume' });
  await h.run(5);
  return answer;
}

const lowest = async (h: Harness): Promise<number> => {
  let low = Infinity;
  expect(await runUntil(h, () => {
    if (at(h, 0) > 1.99) low = Math.min(low, at(h, 2));
    return h.session.state.job?.phase === 'done';
  }, 60_000)).toBe(true);
  return low;
};

describe('the file sets Z itself after the change: Z cannot be zeroed there', () => {
  const words = (by: string) => `The file sets Z itself after this tool change (${by}), so Z can't be zeroed here.`;
  const zeros = (h: Harness) => writes(h).filter((l) => l.startsWith('G10'));
  /** `low`: where the file's own values put the cut, without a zero. */
  it.each([
    { label: 'G49 takes the old tool length away', before: ['G43.1 Z3'], after: ['G49', ...CUT], board: [], by: 'G49, line 5', low: -11 },
    { label: 'G49 takes one away that the board had before Start', before: [], after: ['G49', ...CUT], board: ['G43.1 Z3'], by: 'G49, line 4', low: -11 },
    { label: 'G43.1 with a shorter tool', before: ['G43.1 Z3'], after: ['G43.1 Z1', ...CUT], board: [], by: 'G43.1, line 5', low: -10 },
    { label: 'G43.1', before: [], after: ['G43.1 Z3', ...CUT], board: [], by: 'G43.1, line 4', low: -8 },
    { label: 'G10 L2', before: [], after: ['G10 L2 P1 Z-12', ...CUT], board: [], by: 'G10, line 4', low: -13 },
    { label: 'G10 L20', before: [], after: ['G0 Z5', 'G10 L20 P1 Z9', ...CUT], board: [], by: 'G10, line 5', low: -15 },
  ])('$label', async ({ before, after, board, by, low }) => {
    const h = await touching(file(before, after), board);
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toMatchObject({ allowed: false, reason: words(by) });
    await h.run(2000);
    expect(zeros(h)).toEqual([]);
    expect(h.session.snapshot.job?.toolChange?.zero).toEqual({ system: null, work: null, offset: null, refusal: words(by) });
    // The job can go on with the values of the file.
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await lowest(h)).toBeCloseTo(low, 1);
  });

  /** Two files from the real board (2026-12-31): Run named a height 5 mm too high, as far as the zero had moved. */
  it.each([
    { label: 'refused-z10.nc', up: 'Z10', jog: 5, zero: 0 },
    { label: 'refused-z7.nc', up: 'Z7', jog: 2, zero: -3 },
  ])('$label: G10 L20 where the job stopped; the board goes where the file says', async ({ up, jog, zero }) => {
    const text = ['G21 G90 G17 G54', `G0 ${up}`, 'G1 X1 F600', 'T2 M6', 'G10 L20 P1 Z0', 'G1 Z-1 F300', 'G1 X2 F300', 'M0', 'G0 Z5', 'M30'].join('\n');
    const h = await touching(text, [], jog);
    expect(at(h, 2)).toBe(-5);
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toMatchObject({ allowed: false, reason: words('G10, line 5') });
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'programStop', 60_000)).toBe(true);
    expect(at(h, 2)).toBeCloseTo(zero - 1, 3);
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 60_000)).toBe(true);
    expect(at(h, 2)).toBeCloseTo(zero + 5, 3);
  });

  it('a zero that was set all the same: Resume is refused with the same words, and nothing is sent', async () => {
    const h = await touching(file([], ['G43.1 Z3', ...CUT]), []);
    const { state } = h.session;
    const job = state.job as JobState;
    const t: JobLayerTx = {
      s: { ...state, job: { ...job, toolChange: { ...(job.toolChange as NonNullable<JobState['toolChange']>), zeroed: 1, zeroRead: true } } },
      config: { release: JOBS_RELEASE, manifest: EN_APPROVED, timings: DEFAULT_TIMINGS },
      set: (patch) => (t.s = { ...t.s, ...patch }), emit: () => {}, arm: () => {}, cancel: () => {},
    };
    expect(onJobResume(t, { intent: 'resume' }, 99_999)).toMatchObject({ allowed: false, reason: words('G43.1, line 4') });
  });
});

describe('a second tool change, with Z zeroed at the first one', () => {
  const SECOND = ['T2 M6', 'S1000 M3'];
  const atSecond = async (before: readonly string[], after: readonly string[]): Promise<Harness> => {
    const h = await zeroed(file(before, after), []);
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange' && h.session.state.job.toolChange?.tool === 2, 60_000)).toBe(true);
    await h.run(1000);
    return h;
  };
  const why = (what: string) => `The work offsets changed at the tool change and the rest of the job cannot be checked again: ${what} after the tool change.`;

  it.each([
    { label: 'the length is taken away before it', before: ['G43.1 Z3'], after: [...CUT, 'G49', ...SECOND, ...CUT], reason: why('line 9 of the file changes the tool length'), zeroed: { allowed: true } },
    { label: 'G43.1 Z-3 before it (3 mm too deep)', before: [], after: [...CUT, 'G43.1 Z-3', ...SECOND, ...CUT], reason: why('line 8 of the file changes the tool length'), zeroed: { allowed: true } },
    {
      label: 'the offset is written before it', before: [], after: [...CUT, 'G10 L2 P1 Z-10', ...SECOND, ...CUT], reason: why('line 8 of the file sets the G54 offset'),
      // The check after a zero has always refused a file that writes the offset before the change (replayValues).
      zeroed: { allowed: false, reason: expect.stringContaining('line 8 of the file sets the G54 offset before the tool change') },
    },
  ])('$label: refused without a new zero; what a new one gives', async ({ before, after, reason, zeroed: withZero }) => {
    const h = await atSecond(before, after);
    expect(await resumed(h)).toMatchObject({ allowed: false, reason });
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
    await h.run(3000);
    expect(await resumed(h)).toMatchObject(withZero);
  });

  it('the file sets the length of the new tool after it: no zero, and Resume goes on', async () => {
    const h = await atSecond(['G43.1 Z3'], [...CUT, 'G49', ...SECOND, 'G43.1 Z5', ...CUT]);
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toMatchObject({ allowed: false, reason: expect.stringContaining('(G43.1, line 12)') });
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 60_000)).toBe(true);
  });
});

describe('the depth stays: the job goes on and cuts 1 mm below the touch', () => {
  it.each([
    { label: 'G49 with no tool length, the safety line of many files', before: [], after: ['G40 G49 G80', ...CUT] },
    { label: 'the same G43.1 again', before: ['G43.1 Z3'], after: ['G43.1 Z3', ...CUT] },
    { label: 'G43.1 before the change only', before: ['G43.1 Z3'], after: CUT },
    { label: 'G10 for another system', before: [], after: ['G10 L2 P2 Z-10', ...CUT] },
    { label: 'G10 in X only', before: [], after: ['G10 L2 P1 X0', ...CUT] },
    { label: 'G49 after the last cut', before: ['G43.1 Z3'], after: [...CUT, 'G49', 'G0 X1'] },
  ])('$label', async ({ before, after }) => {
    const h = await zeroed(file(before, after), []);
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await lowest(h)).toBeCloseTo(-6, 1);
  });
});
