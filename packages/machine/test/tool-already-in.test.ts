/**
 * The bit of the file's first tool change is already in the spindle (C42, H74): confirmed at Start, that one change is
 * no stop. Every other tool change, and this one whenever something about it is not certain, stops as always.
 */
import { describe, expect, it } from 'vitest';
import type { ToolInConfirm } from '../src/session/job/holdTypes.ts';
import { onStartJob } from '../src/session/job/start.ts';
import { confirmFor, jobHarness, load, runUntil, start, writes } from './jobHarness.ts';
import { tx } from './jobLayerHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const file = (...lines: string[]): string => ['G21 G90', ...lines, 'M30'].join('\n');
const CUT = ['G1 X2 F600', 'G1 X0'];
const ONE = file('T1 M6', ...CUT);
const TWO = file('T1 M6', ...CUT, 'T2 M6', ...CUT);

/** Starts the loaded file with C42 for T1, as the page sends it, with `change` made to it. */
function startIn(h: Harness, change: Partial<ToolInConfirm> = {}, breakpoints: readonly number[] = []): void {
  const s = h.session.snapshot;
  const tool = { job: s.job!.id, number: 1, epoch: s.epoch, ...change };
  expect(h.session.startJob(breakpoints, { ...confirmFor(h), tool })).toEqual({ allowed: true });
}

async function loaded(text: string): Promise<Harness> {
  const h = await jobHarness();
  await load(h, text);
  expect(h.session.state.live.outputsOff).toBe(true);
  return h;
}

const phase = (h: Harness) => h.session.snapshot.job?.phase;
const changes = (h: Harness): string[] => writes(h).filter((w) => w.includes('M6'));

/** Runs to the end or the next stop, and says where the job stands. */
async function outcome(h: Harness): Promise<{ phase: string | undefined; line: number | undefined; sent: string[] }> {
  await runUntil(h, () => ['toolChange', 'breakpoint', 'done', 'stopped', 'failed'].includes(phase(h) ?? ''));
  return { phase: phase(h), line: h.session.snapshot.job?.toolChange?.line, sent: changes(h) };
}

const STOPPED = { phase: 'toolChange', line: 2, sent: [] };

describe('confirmed', () => {
  it('the M6 line reaches the board once, without a stop, and the reported tool is right', async () => {
    const h = await loaded(ONE);
    startIn(h);
    expect(await outcome(h)).toEqual({ phase: 'done', line: undefined, sent: ['N2 T1 M6'] });
    expect(h.session.read(['tool'])).toEqual({ allowed: true });
    await h.run(500);
    expect(h.session.state.live.tool).toBe(1);
  });

  it('a second change, to another tool, still stops', async () => {
    const h = await loaded(TWO);
    startIn(h);
    expect(await outcome(h)).toEqual({ phase: 'toolChange', line: 5, sent: ['N2 T1 M6'] });
  });

  it('nothing is turned off and no position is read for it; the next change does both', async () => {
    const h = await loaded(TWO);
    startIn(h);
    // The check at Start reads the position for itself: count from its end.
    expect(await runUntil(h, () => phase(h) === 'preparing', 5000, 1)).toBe(true);
    const from = writes(h).length;
    await outcome(h);
    const lines = writes(h).slice(from);
    const at = lines.indexOf('N2 T1 M6');
    const stopLines = (some: string[]) => some.filter((w) => ['M5', 'M9', '{"mpo":null}'].includes(w));
    expect(at).toBeGreaterThan(-1);
    expect(stopLines(lines.slice(0, at))).toEqual([]);
    expect(stopLines(lines.slice(at))).toEqual(['M5', 'M9', '{"mpo":null}']);
  });

  it('a second M6 for the same tool stops', async () => {
    const h = await loaded(file('T1 M6', ...CUT, 'T1 M6', ...CUT));
    startIn(h);
    expect(await outcome(h)).toEqual({ phase: 'toolChange', line: 5, sent: ['N2 T1 M6'] });
  });
});

describe('Run stops at the first tool change as always', () => {
  it('no tick shown at all: Start without C42', async () => {
    const h = await jobHarness();
    await start(h, ONE);
    expect(await outcome(h)).toEqual(STOPPED);
  });

  it.each<[string, Partial<ToolInConfirm>]>([
    ['a different number confirmed', { number: 2 }],
    ['the file changed after the tick', { job: 99 }],
    ['a confirmation of another connection', { epoch: 99 }],
  ])('%s', async (_, change) => {
    const h = await loaded(ONE);
    startIn(h, change);
    expect(await outcome(h)).toEqual(STOPPED);
  });

  it.each<[string, string[], number]>([
    ['the T number is missing on the M6 line', ['T1', 'M6'], 3],
    ['a move before the M6', ['G1 X1 F600', 'T1 M6'], 3],
    ['M3 before the M6', ['M3 S12000', 'T1 M6'], 3],
    ['M7 before the M6', ['M7', 'T1 M6'], 3],
    ['M8 before the M6', ['M8', 'T1 M6'], 3],
  ])('%s', async (_, before, line) => {
    const h = await loaded(file(...before, ...CUT));
    startIn(h);
    expect(await outcome(h)).toEqual({ phase: 'toolChange', line, sent: [] });
  });

});

describe('Run stops at the first tool change when the board or the run is not as confirmed', () => {
  it.each(['M3 S800', 'M7', 'M8'])('%s on at Start', async (on) => {
    const h = await loaded(ONE);
    const request = on.startsWith('M3') ? { output: 'spindle', direction: 'cw', rpm: 800 } as const : { output: on === 'M7' ? 'mist' : 'flood' } as const;
    expect(h.session.request({ intent: 'spindleOn', ...request })).toEqual({ allowed: true });
    await h.run(1000);
    expect(h.session.state.live.outputsOff).toBe(false);
    startIn(h);
    expect(await outcome(h)).toEqual(STOPPED);
  });

  it('spindle and coolant not read at Start', async () => {
    const h = await loaded(ONE);
    const s = h.session.state;
    const { outputsOff: _unread, ...live } = s.live;
    const confirm = { ...confirmFor(h), tool: { job: s.job!.id, number: 1, epoch: s.epoch } };
    const started = (state: typeof s) => {
      const { t } = tx(state);
      expect(onStartJob(t, { intent: 'startJob', breakpoints: [], confirm }, 0)).toEqual({ allowed: true });
      return t.s.job?.toolIn;
    };
    expect(started(s)).toBe(1);
    expect(started({ ...s, live })).toBeUndefined();
  });

  it('a new connection between the tick and Start', async () => {
    const h = await loaded(ONE);
    const { epoch } = h.session.snapshot;
    // On for long enough to prove at the next Connect that it did not restart: the zeros stay, Start is taken.
    await h.run(10_000);
    await h.session.disconnect();
    void h.session.connect(PORT);
    await h.run(3000);
    await load(h, ONE);
    expect(h.session.snapshot.epoch).not.toBe(epoch);
    startIn(h, { epoch });
    expect(await outcome(h)).toEqual(STOPPED);
  });

  it('run again after the end: the answer was for one run', async () => {
    const h = await loaded(ONE);
    startIn(h);
    expect((await outcome(h)).phase).toBe('done');
    await h.run(1000);
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
    expect(await outcome(h)).toMatchObject({ phase: 'toolChange', line: 2 });
  });

  it('run again after a Stop job', async () => {
    const h = await loaded(TWO);
    startIn(h);
    expect((await outcome(h)).line).toBe(5);
    h.session.stopJob();
    await runUntil(h, () => phase(h) === 'stopped');
    await h.run(1000);
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
    expect(await outcome(h)).toMatchObject({ phase: 'toolChange', line: 2 });
  });

  it('a breakpoint at the tool change', async () => {
    const h = await loaded(ONE);
    startIn(h, {}, [2]);
    expect(await outcome(h)).toEqual(STOPPED);
  });

  it('a breakpoint before it', async () => {
    const h = await loaded(file('G54', 'T1 M6', ...CUT));
    startIn(h, {}, [2]);
    expect((await outcome(h)).phase).toBe('breakpoint');
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    await runUntil(h, () => phase(h) !== 'breakpoint' && phase(h) !== 'running' && phase(h) !== 'draining' && phase(h) !== 'outputsOff');
    expect(await outcome(h)).toEqual({ phase: 'toolChange', line: 3, sent: [] });
  });

});

describe('a Pause ends the confirmation', () => {
  it('a Pause before it', async () => {
    const h = await loaded(ONE);
    startIn(h);
    await runUntil(h, () => phase(h) === 'preparing', 5000, 1);
    expect(h.session.state.job?.toolIn).toBe(1);
    await runUntil(h, () => phase(h) === 'running', 5000, 1);
    h.session.feedhold();
    expect(h.session.state.job?.toolIn).toBeUndefined();
  });

  it.each(['read', 'write', 'readback'])('a Pause while the job prepares (line mode %s): Resume stops at the tool change', async (step) => {
    const h = await loaded(ONE);
    startIn(h);
    expect(await runUntil(h, () => phase(h) === 'preparing' && h.session.state.rxm.step?.kind === step, 5000, 1)).toBe(true);
    expect(h.session.state.job?.toolIn).toBe(1);
    h.session.feedhold();
    expect(h.session.state.job?.toolIn).toBeUndefined();
    expect(await runUntil(h, () => phase(h) === 'paused', 5000)).toBe(true);
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await outcome(h)).toEqual(STOPPED);
  });

  it('a Pause during the check ends that start, and the next one stops', async () => {
    const h = await loaded(ONE);
    startIn(h);
    expect(phase(h)).toBe('checking');
    h.session.feedhold();
    expect(phase(h)).toBe('failed');
    await h.run(1000);
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
    expect(await outcome(h)).toEqual(STOPPED);
  });
});
