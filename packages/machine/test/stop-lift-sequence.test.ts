/** T-S147, part 4: after the closing answers of Stop job, one lift, straight up, and only then "Stopped". */
import { describe, expect, it } from 'vitest';
import { checkWrite } from '../src/session/writePolicy.ts';
import { JOBS_RELEASE_NO_FI, runUntil, writes, zigzag } from './jobHarness.ts';
import type { SessionState } from '../src/index.ts';
import type { OverrideState } from '../src/session/overrides/model.ts';
import { liftNow } from '../src/session/stopLift/check.ts';
import { DOWN, LiftDriver, bytes, cutting, liftBoard, liftOf as lift, liftSetting, swap, type LiftBoardOptions, type Swap } from './liftHarness.ts';
import type { Harness } from './sessionHarness.ts';

const INCH = zigzag(60, [], 1).replace('G21', 'G20').replaceAll('F3000', 'F100').replace('G0 X0 Y0', 'G0 X0 Y0 Z-0.1');
const UP = 'G53 G0 Z4';

interface Stopped {
  readonly h: Harness;
  /** Written after the last closing line. */
  readonly after: readonly string[];
  /** From the answer to the last closing line to "Stopped", ms. */
  readonly ms: number;
}

async function stop({ text = DOWN, lines = {}, options = {} }: { text?: string; lines?: Swap; options?: LiftBoardOptions } = {}): Promise<Stopped> {
  const h = await liftBoard(options);
  await cutting(h, text);
  swap(h, lines);
  const from = writes(h).length;
  h.session.stopJob('page');
  const closing = () => writes(h).slice(from).findIndex((w) => w === 'G90' || w === 'G90 G20');
  expect(await runUntil(h, () => closing() >= 0, 5000, 1)).toBe(true);
  const last = from + closing() + 1;
  const at = h.clock.now();
  expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 15_000, 1)).toBe(true);
  return { h, after: writes(h).slice(last), ms: h.clock.now() - at };
}

const gcode = (after: readonly string[]) => after.filter((w) => !w.startsWith('{'));

describe('the lift', () => {
  it('raises Z once, to the height, and says "Stopped" only then', async () => {
    const { h, after } = await stop();
    expect(gcode(after)).toEqual(['G90 G21', UP]);
    expect(h.session.state.live.mpo.z).toBeCloseTo(4, 2);
    expect(lift(h)).toEqual({ state: 'closed', why: 'reached' });
    expect(h.session.state.job?.message).toContain('Stopped at line');
    expect(h.session.state.base).toMatch(/^IDLE_/);
    expect(h.session.state.notices.homedAxes).toContain('z');
    await h.run(5000);
    expect(writes(h).filter((w) => w.startsWith('G53'))).toEqual([UP]);
  });

  it('writes nothing before two complete polls at rest and every fact read after them', async () => {
    const { after } = await stop();
    const reads = after.slice(0, after.indexOf('G90 G21'));
    const poll = ['{"stat":null}', '{"hold":null}', '{"vel":null}', '{"qr":null}'];
    expect(reads.slice(0, 8)).toEqual([...poll, ...poll]);
    expect(reads.slice(8).sort()).toEqual(['mpo', 'hom', 'home', 'z', 'unit', 'dist', 'spe', 'spc', 'sps', 'cof', 'com'].map((k) => `{"${k}":null}`).sort());
    // G90 G21 is answered: the board must say itself that it holds, and print the Z limits in it.
    expect(after.slice(after.indexOf('G90 G21') + 1, after.indexOf(UP))).toEqual(['{"unit":null}', '{"dist":null}', '{"z":null}']);
  });

  it.each<[string, string, unknown]>([
    ['still reads inches', 'unit', 0],
    ['is in G91', 'dist', 1],
  ])('writes no move when the board %s after G90 G21', async (_name, token, value) => {
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page');
    expect(await runUntil(h, () => h.session.state.motion?.lift?.step === 'confirm', 5000, 1)).toBe(true);
    const d = new LiftDriver(h.session.state);
    const at = (h.session.state.motion?.lift?.prepared as number) + 1;
    const { z, unit, dist } = d.state.values;
    const values = { ...d.state.values, z: { ...z!, at }, unit: { ...unit!, at }, dist: { ...dist!, at } };
    const ready = { ...d.state, values, queue: [], expected: [], writing: null };
    const run = ready.motion!.lift!;
    const now = (s: SessionState) => liftNow(s, run, 2);
    expect(now(ready)).toMatchObject({ kind: 'lift', line: UP });
    expect(now({ ...ready, values: { ...values, [token]: { value, status: 0, at } as never } })).toEqual({ kind: 'unavailable' });
    expect(now({ ...ready, values: { ...values, [token]: { ...values[token as 'unit' | 'dist'], at: at - 1 } } })).toEqual({ kind: 'unavailable' });
    const { [token]: _gone, ...without } = values as SessionState['values'];
    expect(now({ ...ready, values: without })).toEqual({ kind: 'unavailable' });
  });

  it('writes no move when the board answered G90 G21 and is in inches all the same', async () => {
    const { h, after } = await stop({ lines: { 'G90 G21': 'G90 G20' } });
    expect(gcode(after)).toEqual(['G90 G21']);
    expect(after).toContain('{"unit":null}');
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
  });

  it('writes no move when the board refuses to say it again', async () => {
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page');
    await runUntil(h, () => h.session.state.motion?.lift?.step === 'prepare', 5000, 1);
    swap(h, { '{"unit":null}': '{"nosuch":null}' });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000, 1)).toBe(true);
    expect(writes(h).filter((w) => w.startsWith('G53'))).toEqual([]);
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
  });

  it('puts inches back after a file in inches', async () => {
    const { h, after } = await stop({ text: INCH });
    expect(gcode(after)).toEqual(['G90 G21', UP, 'G90 G20']);
    expect(lift(h)).toEqual({ state: 'closed', why: 'reached' });
    expect(h.session.state.live.mpo.z).toBeCloseTo(4, 2);
  });
});

describe('the once-a-second read of the overrides', () => {
  // The lift takes its facts about 190 to 390 ms after the press, depending on how long the hold took.
  it.each([180, 220, 260, 300, 340, 380])('due %d ms after the press, it waits for the end of the lift and costs no stop its lift', async (ms) => {
    const h = await liftBoard();
    await cutting(h);
    const due = () => ((h.session.state as OverrideState).overrides?.nextRead ?? 0) - h.clock.now();
    expect(await runUntil(h, () => due() > ms, 3000, 1)).toBe(true);
    expect(await runUntil(h, () => due() <= ms, 3000, 1)).toBe(true);
    h.session.stopJob('page');
    expect(await runUntil(h, () => h.session.state.motion?.phase === 'lift', 5000, 1)).toBe(true);
    const from = writes(h).length;
    expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 15_000, 1)).toBe(true);
    expect(lift(h)).toEqual({ state: 'closed', why: 'reached' });
    expect(writes(h).slice(from)).not.toContain('{"mfo":null}');
    await h.run(2000);
    expect(writes(h).slice(from)).toContain('{"mfo":null}');
  });
});

describe('no lift, and "Stopped" at once', () => {
  it('when Z is at the height already', async () => {
    const { h, after, ms } = await stop({ options: { choice: { z: -5 } } });
    expect(gcode(after)).toEqual([]);
    expect(lift(h)).toEqual({ state: 'closed', why: 'atHeight' });
    expect(ms).toBeLessThan(250);
  });

  it('when the board refuses a read', async () => {
    const { h, after, ms } = await stop({ lines: { '{"mpo":null}': '{"nosuch":null}' } });
    expect(gcode(after)).toEqual([]);
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
    expect(ms).toBeLessThan(100);
    expect(after).not.toContain('{"com":null}');
  });

  it('when the board refuses a poll', async () => {
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page');
    await runUntil(h, () => h.session.state.motion?.phase === 'lift', 5000, 1);
    swap(h, { '{"vel":null}': '{"nosuch":null}' });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 200, 1)).toBe(true);
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
  });

  it('when the board refused a closing line of the stop', async () => {
    const { h, after } = await stop({ lines: { M9: 'M999' } });
    expect(after).not.toContain('{"cof":null}');
    expect(gcode(after)).toEqual([]);
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
  });

  it('when the board refuses the preparation', async () => {
    const { h, after } = await stop({ lines: { 'G90 G21': 'G90 G999' } });
    expect(gcode(after)).toEqual(['G90 G21']);
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
    expect(h.session.state.fault).toBeNull();
  });

  it('puts inches back when the preparation was answered too late', async () => {
    const { h, after } = await stop({ text: INCH, lines: { 'G90 G21': 1200 } });
    expect(gcode(after)).toEqual(['G90 G21', 'G90 G20']);
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
    await h.run(500);
    expect(h.session.state.live.unit).toBe(0);
  });

  it('waits no longer than a second for the inches', async () => {
    const { h, ms } = await stop({ text: INCH, lines: { 'G90 G21': null } });
    expect(ms).toBeLessThan(2050);
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
  });

  it('when the choice becomes Off while the facts are read', async () => {
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page');
    await runUntil(h, () => h.session.state.motion?.lift?.step === 'read', 5000, 1);
    h.session.bindLift(liftSetting(h.session.state, 'off', 2));
    await runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000, 1);
    expect(lift(h)).toEqual({ state: 'closed', why: 'changed' });
    expect(writes(h).filter((w) => w === 'G90 G21')).toEqual([]);
  });
});

describe('a board that says nothing', () => {
  it.each(['{"stat":null}', '{"home":null}', 'G90 G21'])('no answer to %s: no lift, and "Stopped" after twice the measured time', async (line) => {
    // The stop itself needs its polls, so the silence begins after its last closing line.
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page');
    await runUntil(h, () => h.session.state.motion?.phase === 'lift', 5000, 1);
    const at = h.clock.now();
    swap(h, { [line]: null });
    // The first poll may be on its way already; the second is not.
    expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000, 1)).toBe(true);
    expect(h.clock.now() - at).toBeGreaterThanOrEqual(800);
    expect(h.clock.now() - at).toBeLessThanOrEqual(910);
    expect(lift(h)).toEqual({ state: 'closed', why: 'unavailable' });
    await h.run(5000);
    expect(writes(h).filter((w) => w.startsWith('G53'))).toEqual([]);
  });
});

describe('the write gate', () => {
  const NEXT: Readonly<Record<string, string>> = { prepare: 'G90 G21', move: UP, restore: 'G90 G20' };

  it('lets each line out at its own step only, and only as planned', async () => {
    const h = await liftBoard();
    await cutting(h, INCH);
    h.session.stopJob('page');
    const seen = new Set<string>();
    await runUntil(h, () => {
      const s = h.session.state;
      const step = s.motion?.lift?.step;
      if (step === undefined) return s.job?.phase === 'stopped';
      seen.add(step);
      const gate = (state: typeof s, line: string) => checkWrite(state, state, JOBS_RELEASE_NO_FI, bytes(`${line}\n`), 'motion', 'postStopLift');
      for (const line of Object.values(NEXT)) {
        if (line === NEXT[step]) expect(gate(s, line)).toBeUndefined();
        else expect(gate(s, line)?.kind).toBe('refused');
      }
      expect(gate(s, 'G53 G0 Z4.5')?.kind).toBe('refused');
      expect(gate({ ...s, motion: { ...s.motion!, phase: 'hold' } }, NEXT[step] ?? UP)?.kind).toBe('denied');
      expect(gate({ ...s, overlays: ['STALE'] }, NEXT[step] ?? UP)?.kind).toBe('denied');
      if (step === 'prepare') expect(gate({ ...s, job: { ...s.job!, lift: { state: 'closed', why: 'pressedAgain' } } }, 'G90 G21')?.kind).toBe('denied');
      return false;
    }, 15_000, 1);
    expect([...seen]).toEqual(['rest', 'read', 'prepare', 'confirm', 'move', 'settle', 'verify', 'restore']);
  });
});

describe('after the lift was written', () => {
  it('claims no success when the inches were not put back', async () => {
    for (const line of ['G90 G999', null]) {
      const h = await liftBoard();
      await cutting(h, INCH);
      h.session.stopJob('page');
      await runUntil(h, () => h.session.state.motion?.lift?.step === 'settle', 5000, 1);
      swap(h, { 'G90 G20': line });
      expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 5000, 1)).toBe(true);
      expect(lift(h)).toEqual({ state: 'closed', why: 'notVerified' });
    }
  });

  it.each<[string, Swap]>([
    ['stops short of the height', { [UP]: 'G53 G0 Z3' }],
    ['moves another axis', { [UP]: 'G53 G0 X9 Z4' }],
    ['refuses the line', { [UP]: 'G53 G0 G999' }],
  ])('a board that %s is stopped again; its position is no longer trusted, and no second lift follows', async (_name, lines) => {
    const { h, after } = await stop({ lines });
    expect(gcode(after)).toEqual(['G90 G21', UP, '!', 'M5', 'M9', 'G90']);
    expect(lift(h)).toEqual({ state: 'closed', why: 'notVerified' });
    expect(h.session.state.notices.homedAxes).toEqual([]);
  });

  it('a board that never moves is stopped after the travel time and one second', async () => {
    const { h, after } = await stop({ lines: { [UP]: null } });
    expect(gcode(after).slice(0, 3)).toEqual(['G90 G21', UP, '!']);
    expect(lift(h)).toEqual({ state: 'closed', why: 'notVerified' });
  });
});
