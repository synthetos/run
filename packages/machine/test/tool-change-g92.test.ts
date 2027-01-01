/**
 * G92 around a tool change (SAFETY H74): after a Z zero there, Resume checks the rest of the job with the shift the
 * board really has, and a file that takes the shift away after the change does not cut off by it.
 */
import { describe, expect, it } from 'vitest';
import { onJobResume, type JobLayerTx } from '../src/session/job.ts';
import { DEFAULT_TIMINGS, type JobState, type SessionState } from '../src/session/types.ts';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const CUT = ['G0 X2 Y2', 'G0 Z1', 'G1 Z-1 F300', 'G0 Z1'];
const file = (before: readonly string[], after: readonly string[]) => ['G21 G90', ...before, 'T1 M6', 'S1000 M3', ...after, 'M5', 'M30'].join('\n');

/** The job at its tool change, G54 Z at machine -10; the new tool touches the work 5 mm below where the file left Z. */
async function atChange(text: string, board: readonly string[] = []): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 Z-10', ...board]) for (const byte of new TextEncoder().encode(`${line}\n`)) h.device.receive(byte, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  await start(h, text);
  await touchAndZero(h);
  return h;
}

async function touchAndZero(h: Harness): Promise<void> {
  expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 30_000)).toBe(true);
  await h.run(1000);
  expect(h.session.request({ intent: 'jog', axes: { z: -1 }, distanceMm: 5, feed: 300 })).toEqual({ allowed: true });
  await h.run(4000);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(3000);
  expect(h.session.state.notices.change?.kind).toBe('done');
}

/** Resume's answer; the check of a longer file takes more than one turn of the clock. */
async function resumed(h: Harness): Promise<unknown> {
  const answer = h.session.resumeChecked({ intent: 'resume' });
  await h.run(5);
  return answer;
}

const machineZ =(h: Harness) => h.device.snapshot().position[2] as number;

/** Where Resume's check says the first Z move (to Z1) goes, and the lowest Z the machine reaches once it has risen there. */
async function depths(h: Harness): Promise<{ readonly checked: number; readonly cut: number }> {
  const touch = machineZ(h);
  expect(await resumed(h)).toEqual({ allowed: true });
  const notes = h.session.state.job?.events.map((e) => /^With the new Z zero, line \d+: Z would reach machine (-?[\d.]+) mm/.exec(e.text)?.[1]);
  const note = notes?.filter((z) => z !== undefined).at(-1);
  let low = Infinity;
  let risen = false;
  expect(await runUntil(h, () => {
    risen ||= machineZ(h) > touch + 0.5;
    if (risen) low = Math.min(low, machineZ(h));
    return h.session.state.job?.phase === 'done';
  }, 60_000)).toBe(true);
  return { checked: Number(note), cut: low };
}

const refused = (line: number) => `The work offsets changed at the tool change and the rest of the job cannot be checked again: line ${line} of the file changes the G92 offset after the tool change.`;

describe('the check after the zero says where the machine goes', () => {
  it.each([
    { label: 'no G92', before: [], after: CUT, board: [] },
    { label: 'G92 Z0 in the file before the change', before: ['G92 Z0'], after: CUT, board: [] },
    { label: 'G92 on the board before Start', before: [], after: CUT, board: ['G92 Z12'] },
    { label: 'G92.1 after the change with no G92 in force', before: [], after: ['G92.1', ...CUT], board: [] },
    { label: 'G92 taken away before the change, again after it', before: ['G92.1'], after: ['G92.1', ...CUT], board: ['G92 Z12'] },
    { label: 'G92 taken away after the last cut', before: ['G92 Z0'], after: [...CUT, 'G92.1', 'G0 X1'], board: [] },
    { label: 'G92 in X only, after the change', before: [], after: ['G0 X1', 'G92 X0', ...CUT], board: [] },
  ])('$label', async ({ before, after, board }) => {
    const h = await atChange(file(before, after), board);
    const { checked, cut } = await depths(h);
    expect(cut).toBeCloseTo(-6, 1);
    expect(checked).toBeCloseTo(-4, 3);
  });

  it('a second tool change, with a G92 set in between after the first zero', async () => {
    const h = await atChange(file([], [...CUT, 'G53 G0 Z0', 'G92 Z0', 'T2 M6', 'S1000 M3', ...CUT]));
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.toolChange?.tool === 2, 60_000)).toBe(true);
    await touchAndZero(h);
    const { checked, cut } = await depths(h);
    expect(cut).toBeCloseTo(-6, 1);
    expect(checked).toBeCloseTo(-4, 3);
  });
});

describe('the cut would be off by the shift: Resume is refused, and nothing is sent', () => {
  it.each([
    { label: 'G92 before the change, G92.1 after it', before: ['G92 Z0'], after: ['G92.1', ...CUT], board: [], line: 5 },
    { label: 'G92 on the board, G92.1 after the change', before: [], after: ['G92.1', ...CUT], board: ['G92 Z12'], line: 4 },
    { label: 'the file sets Z itself with G92, then takes that away too', before: ['G92 Z0'], after: ['G0 Z1', 'G92 Z1', 'G92.1', ...CUT], board: [], line: 7 },
    { label: 'the same with the G92 on the board', before: [], after: ['G0 Z1', 'G92 Z1', 'G92.1', ...CUT], board: ['G92 Z12'], line: 6 },
  ])('$label', async ({ before, after, board, line }) => {
    const h = await atChange(file(before, after), board);
    const sent = writes(h).length;
    expect(await resumed(h)).toMatchObject({ allowed: false, reason: refused(line) });
    await h.run(1000);
    expect(writes(h).slice(sent).filter((l) => /^(N|G|M|T)/.test(l))).toEqual([]);
    expect(h.session.state.job?.phase).toBe('toolChange');
  });
});

describe('a second tool change where Z is not zeroed: the zero of the first one still counts', () => {
  /** At T2, zeroed at T1 only. */
  async function atSecond(after: readonly string[]): Promise<Harness> {
    const h = await atChange(file(['G92 Z0'], after));
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange' && h.session.state.job.toolChange?.tool === 2, 60_000)).toBe(true);
    await h.run(1000);
    return h;
  }

  /** At T3, zeroed at T1 and T2. */
  async function atThird(after: readonly string[]): Promise<Harness> {
    const h = await atSecond(after);
    await touchAndZero(h);
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange' && h.session.state.job.toolChange?.tool === 3, 60_000)).toBe(true);
    await h.run(1000);
    return h;
  }

  it.each([
    { label: 'G92.1 before T2', after: ['G92.1', 'T2 M6', 'S1000 M3', ...CUT], line: 5 },
    { label: 'G92.1 after T2', after: [...CUT, 'T2 M6', 'S1000 M3', 'G92.1', ...CUT], line: 11 },
  ])('$label: Resume is refused until Z is zeroed', async ({ after, line }) => {
    const h = await atSecond(after);
    expect(await resumed(h)).toMatchObject({ allowed: false, reason: refused(line) });
    expect(h.session.state.job?.phase).toBe('toolChange');
    if (line !== 5) return;
    // The zero at T2 takes the place of the old one.
    await touchAndZero(h);
    const touch = machineZ(h);
    expect((await depths(h)).cut).toBeCloseTo(touch - 1, 1);
  });

  it('the shift stays: Resume goes on at the depth of the first zero', async () => {
    const h = await atSecond([...CUT, 'T2 M6', 'S1000 M3', ...CUT]);
    expect(await resumed(h)).toEqual({ allowed: true });
    let low = Infinity;
    expect(await runUntil(h, () => { low = Math.min(low, machineZ(h)); return h.session.state.job?.phase === 'done'; }, 60_000)).toBe(true);
    expect(low).toBeCloseTo(-6, 1);
  });

  it.each([
    { label: 'the shift of the first one is gone', off: ['G92.1'], answer: { allowed: false, reason: refused(18) } },
    { label: 'the shift stays', off: [], answer: { allowed: true } },
  ])('each system has its own: G54 zeroed at T1, G55 at T2, none at T3, which cuts in G54 again; $label', async ({ off, answer }) => {
    const h = await atThird([...CUT, 'G55', 'G53 G0 Z0', 'T2 M6', 'S1000 M3', ...CUT, 'G53 G0 Z0', ...off, 'G54', 'T3 M6', 'S1000 M3', ...CUT]);
    expect(await resumed(h)).toMatchObject(answer);
  });

  it('a system zeroed again at T2 has only that zero: a shift taken away before it does not count at T3', async () => {
    const h = await atThird([...CUT, 'G92.1', 'T2 M6', 'S1000 M3', ...CUT, 'T3 M6', 'S1000 M3', ...CUT]);
    expect(await resumed(h)).toEqual({ allowed: true });
  });

  it('the zero of the second system counts too: G54 zeroed at T1, G55 at T2, and T3 cuts in G55 without the shift', async () => {
    const h = await atThird([...CUT, 'G55', 'G53 G0 Z0', 'T2 M6', 'S1000 M3', ...CUT, 'T3 M6', 'S1000 M3', 'G92.1', ...CUT]);
    expect(await resumed(h)).toMatchObject({ allowed: false, reason: refused(19) });
  });

  it('the zero of an earlier run of the job counts no more', async () => {
    const h = await atSecond(['T2 M6', 'S1000 M3', ...CUT]);
    expect(h.session.state.job?.lastZeros).toMatchObject([{ line: 3, system: 1 }]);
    expect(await resumed(h)).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 60_000)).toBe(true);
    await h.run(3000);
    // The M30 took the G92 of the file away, so its last zero is open (zero-under-g92.test.ts).
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
    await h.run(3000);
    await start(h, h.session.state.job?.source.text as string);
    expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 30_000)).toBe(true);
    expect(h.session.state.job?.lastZeros).toBeUndefined();
  });
});

it('a file that sets Z itself with G92 where the tool was jogged to: that depth is not known, and not guessed', async () => {
  const h = await atChange(file([], ['G92 Z0', ...CUT]));
  expect(await resumed(h)).toMatchObject({
    allowed: false, reason: 'With the new Z zero the rest of the job cannot be checked against the travel: line 5: the machine position of Z is not known.',
  });
});

it('an offset the check needs was not read: refused', async () => {
  const { session: { state } } = await atChange(file(['G92 Z0'], CUT));
  const job = state.job as JobState;
  const resume = (g92: unknown, patch: Partial<JobState> = {}) => {
    const t: JobLayerTx = {
      s: { ...state, values: { ...state.values, g92 } as SessionState['values'], job: { ...job, ...patch } },
      config: { release: JOBS_RELEASE, manifest: EN_APPROVED, timings: DEFAULT_TIMINGS },
      set: (patch) => (t.s = { ...t.s, ...patch }), emit: () => {}, arm: () => {}, cancel: () => {},
    };
    return onJobResume(t, { intent: 'resume' }, 99_999);
  };
  const read = state.values['g92'] as NonNullable<SessionState['values'][string]>;
  const why = (reason: string) => ({ allowed: false, reason: expect.stringContaining(`cannot be checked again: ${reason}.`) });
  expect(resume(read)).toEqual({ allowed: true });
  expect(resume(undefined)).toMatchObject(why('the G92 offset was not read again after the change'));
  expect(resume({ ...read, at: state.job?.toolChange?.stoppedAt })).toMatchObject(why('the G92 offset was not read again after the change'));
  expect(resume({ ...read, status: 100 })).toMatchObject(why('the G92 Z offset was not read'));
  const { unit: _unit, ...noUnits } = job.startValues as SessionState['values'];
  expect(resume(read, { startValues: { ...job.startValues, g54: { value: null, status: 100, at: 0 } } })).toMatchObject(why('the G54 Z offset was not read'));
  // The units read neither at Start nor at the stop: the numbers mean nothing.
  const toolChange = { ...(job.toolChange as NonNullable<JobState['toolChange']>), units: undefined };
  expect(resume(read, { startValues: noUnits, toolChange })).toMatchObject(why('the board is in other units than when the job was checked'));
});
