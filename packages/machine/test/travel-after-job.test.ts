/**
 * After the M30 of a job in G55 or with a G92 the board still prints that job's `ofs` until its next G-code line (bench
 * 201, 450.08, 2026-12-31). The travel checks may not take it for a tool length: at Start, at Resume after a tool
 * change, for a typed line and for the "lower Z zero" advice. The true offset is machine minus work position, read at
 * one rest. The model board's X and Y travel is 0 to 150 mm, Z 0 to 75 mm.
 */
import { describe, expect, it } from 'vitest';
import { liveStart } from '../src/session/job/model.ts';
import { acceptReadback, beginReceipt } from '../src/session/changeReceipt.ts';
import { JOB_PREP_TOKENS } from '../src/session/job/limits.ts';
import { prepare } from '../src/session/job/prepare.ts';
import { resumeSteps } from '../src/session/job/resumeCheck.ts';
import { maybeRereadOffsets } from '../src/session/jobOffsets.ts';
import { Tx } from '../src/session/reducers/transaction.ts';
import { withRestOffset } from '../src/session/restOffset.ts';
import { complete } from '../src/session/steps.ts';
import type { ReadValue, SessionState } from '../src/session/types.ts';
import { confirmFor, EN_APPROVED, JOBS_RELEASE, jobHarness, load, runUntil, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const IN_G55 = 'G21 G90 G55\nG1 X20 Y20 Z5 F3000\nM30';
const WITH_G92 = 'G21 G90 G54\nG92 X-8\nG1 X20 Y20 Z5 F3000\nM30';
const JOBS = [['in G55', IN_G55], ['with a G92', WITH_G92]] as const;

/** G54 at X 3 Y 11, G55 at X -5 Y -6, after `job`. */
async function after(job: string, setup: readonly string[] = []) {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 X3 Y11', 'G10 L2 P2 X-5 Y-6', ...setup, 'G21 G90 G54']) {
    for (const b of new TextEncoder().encode(`${line}\n`)) h.device.receive(b, false);
    await h.run(300);
  }
  void h.session.connect(PORT);
  await h.run(4000);
  await load(h, job);
  expect(h.session.startJob([], confirmFor(h)).allowed).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 60_000)).toBe(true);
  await h.run(4000);
  return h;
}

const travel = (h: Awaited<ReturnType<typeof after>>) => h.session.snapshot.job?.report?.travel;
const tool = (s: SessionState) => liveStart(s).toolOffset;

describe.each(JOBS)('after a job %s', (_, job) => {
  it('a file that fits gets no question', async () => {
    const h = await after(job);
    await load(h, 'G21 G90 G54\nG1 X1 Y20 F600\nM30');
    expect(h.session.snapshot.job?.report?.blocked).toBe(false);
    expect(travel(h)).toEqual({ block: null, confirm: null });
    expect(tool(h.session.state)).toEqual({ X: 0, Y: 0, Z: 0 });
  });

  it('a file that goes past the travel is found, at the true place', async () => {
    const h = await after(job);
    await load(h, 'G21 G90 G54\nG1 X149 Y20 F600\nM30');
    expect(travel(h)?.confirm?.past).toMatchObject({ axis: 'X', reach: 152, limit: 150 });
  });

  it('a typed line is checked from the true offset', async () => {
    const h = await after(job);
    const type = async (line: string) => {
      expect(h.session.request({ intent: 'typedMove', line, lowZ: 'asTyped' }).allowed).toBe(true);
      await runUntil(h, () => h.session.state.motion === null, 20_000);
      return h.session.snapshot.notices.typed;
    };
    expect(await type('G1 X149 F3000')).toMatchObject({ kind: 'confirm', travel: { past: { axis: 'X', reach: 152 } } });
    expect(await type('G1 X1 F3000')).toMatchObject({ kind: 'done' });
    await h.run(1000);
    expect(h.session.snapshot.live.mpo.x).toBe(4);
  });

  it('Resume after a new Z zero at a tool change checks from the true offset', async () => {
    const h = await after(job, ['G10 L2 P2 X-5 Y-6 Z4']);
    await load(h, 'G21 G90 G54\nG1 X1 Y20 Z10 F3000\nT1 M6\nG1 X2 Z1\nM30');
    expect(h.session.startJob([], confirmFor(h)).allowed).toBe(true);
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange', 20_000)).toBe(true);
    await h.run(2000);
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] }).allowed).toBe(true);
    await h.run(4000);
    // Z 10 is the new zero; X 2 is machine 5.
    const s = h.session.state;
    expect(s.values['g54']?.value).toMatchObject({ z: 10 });
    const result = complete(resumeSteps(s));
    expect(result).toEqual({ refusal: null, note: null });
  });

  it('the lower Z zero advice starts from the true offset', async () => {
    const h = await after(job);
    const file = 'G21 G90 G54\nG0 Z5\nG1 X20 Y20 Z-1 F600\nM30';
    await load(h, file);
    const s = h.session.state;
    const at = (key: string, z: number) => ({ ...s.values[key]!, value: { ...(s.values[key]?.value as object), z } });
    // Homed by a cycle, with Zero pressed at the top of Z: machine 74, work 0.
    const top: SessionState = {
      ...s, live: { ...s.live, home: 1 }, notices: { ...s.notices, homedAxes: ['x', 'y', 'z'] },
      values: {
        ...s.values, hom: { value: { x: 1, y: 1, z: 1, a: 0, b: 0, c: 0 }, status: 0, at: 1 }, g54: at('g54', 74), mpo: at('mpo', 74),
        pos: { ...at('pos', 0), machine: { ...(s.values['pos']?.machine as object), z: 74 } },
      },
    };
    expect(complete(prepare(top)).plan.report.travel?.block).toMatchObject({ text: expect.stringContaining('Z would reach machine 79 mm'), lowerZero: true });
  });
});

describe('a tool length kept from a job', () => {
  const entry = (value: unknown, more: object = {}) => ({ value, status: 0, at: 9, ...more }) as ReadValue;
  const zero = { x: 0, y: 0, z: 0 };
  async function withTool(unit: 0 | 1, pos: object, machine: object): Promise<SessionState> {
    const h = await jobHarness({ rxm: 1 });
    const s = h.session.state;
    const k = unit === 0 ? 25.4 : 1;
    return { ...s, values: { ...s.values, unit: entry(unit), coor: entry(1), g54: entry({ x: 1, y: 2, z: 0 }), g92: entry(zero), ofs: entry({ x: k, y: 2 * k, z: 7 }), pos: entry(pos, { machine }) } };
  }

  it('is machine minus work position beyond the saved offset', async () => {
    expect(tool(await withTool(1, { x: 9, y: 8, z: -7 }, { x: 10, y: 10, z: 0 }))).toEqual({ X: 0, Y: 0, Z: 7 });
    expect(tool(await withTool(0, { x: 0, y: 0, z: -1 }, { x: 25.4, y: 50.8, z: 0 }))).toEqual({ X: 0, Y: 0, Z: 25.4 });
  });

  it('is not read without the proof at rest, also when `ofs` is there', async () => {
    const s = await withTool(1, zero, zero);
    const { machine: _machine, ...pos } = s.values['pos']!;
    expect(tool({ ...s, values: { ...s.values, pos } })).toBeUndefined();
    const { pos: _pos, ...values } = s.values;
    expect(tool({ ...s, values })).toBeUndefined();
    // The proof still counts when `ofs` itself was not read.
    expect(tool({ ...s, values: { ...s.values, ofs: entry(null), pos: entry({ x: -1, y: -2, z: 0 }, { machine: zero }) } })).toEqual({ X: 0, Y: 0, Z: 0 });
  });
});

it('Resume after a new Z zero on a board in inches: the new zero is no tool length', async () => {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const b of new TextEncoder().encode('G20 G90 G54\n')) h.device.receive(b, false);
  await h.run(300);
  void h.session.connect(PORT);
  await h.run(4000);
  // Z 0.9 in is the new zero, 22.86 mm up: Z 2 in from there is machine 73.66 mm, inside the 75 mm.
  await load(h, 'G20 G90 G54\nG1 X0.1 Z0.9 F60\nT1 M6\nG1 Z2\nM30');
  expect(h.session.startJob([], confirmFor(h)).allowed).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange', 30_000)).toBe(true);
  await h.run(2000);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] }).allowed).toBe(true);
  await h.run(4000);
  const s = h.session.state;
  expect(s.values['g54']?.value).toMatchObject({ z: 0.9 });
  expect(complete(resumeSteps(s))).toEqual({ refusal: null, note: null });
  // Without the work position at Start the total offset alone is enough, while it adds up.
  const { pos: _pos, ...startValues } = s.job!.startValues!;
  expect(complete(resumeSteps({ ...s, job: { ...s.job!, startValues } }))).toEqual({ refusal: null, note: null });
});

describe('the reads at Start', () => {
  it.each([['Pause', { intent: 'feedhold' }], ['Stop job', { intent: 'stopJob' }]] as const)('%s goes out at once between the position reads', async (_, press) => {
    const h = await jobHarness({ rxm: 1 });
    await load(h, 'G21 G90\nG1 X5 F600\nM30');
    const from = writes(h).length;
    expect(h.session.startJob([], confirmFor(h)).allowed).toBe(true);
    expect(await runUntil(h, () => writes(h).slice(from).includes('{"pos":null}'), 2000, 1)).toBe(true);
    const mark = writes(h).length;
    expect(h.session.request(press).allowed).toBe(true);
    await h.run(0);
    expect(writes(h)[mark]).toBe('!');
    await h.run(3000);
    expect(writes(h).slice(from).some((line) => line.startsWith('N'))).toBe(false);
  });
});

describe('the check after Stop job', () => {
  it('reads the board again when `ofs` cannot be the offset in force', async () => {
    const s = await after(IN_G55).then((h) => h.session.state);
    const { machine: _machine, ...pos } = s.values['pos'] ?? { value: null, status: -1, at: 0 };
    const stopped = (ofs: unknown) => {
      const job = { ...s.job!, phase: 'stopped' as const, offsetsReread: 'reviewAfterStop' as const };
      const at = (s.job?.endedAt ?? 0) + 1;
      const t = new Tx({} as never, { ...s, offsetsDue: at - 1, job, values: { ...s.values, pos, mpo: { ...s.values['mpo']!, at }, ofs: { value: ofs as never, status: 0, at } } });
      maybeRereadOffsets(t, true);
      return t;
    };
    expect(stopped({ x: 3, y: 11, z: 0 }).s.job).toMatchObject({ phase: 'loading', check: { purpose: 'load' } });
    const old = stopped({ x: -5, y: -6, z: 0 });
    expect(old.s.job).toMatchObject({ phase: 'loading', previousEnd: 'stopped', check: undefined });
    maybeRereadOffsets(old, true);
    expect(old.s.queue.map((q) => q.token)).toEqual(JOB_PREP_TOKENS);
  });
});

describe('the check after Zero with a tool length kept', () => {
  it('reads the board again, and the file is not blocked for an offset that is not read', async () => {
    const h = await jobHarness({ rxm: 1 });
    await load(h, 'G21 G90\nG1 X5 F600\nM30');
    const s = h.session.state;
    const t = new Tx({} as never, s);
    const receipt = beginReceipt(t, ['ofs', 'pos'], 'Offsets read back.', 9);
    // 7 mm of tool length in `ofs`, which the saved offset and the G92 do not explain.
    acceptReadback(t, { receipt, token: 'ofs', purpose: 'request' }, { at: 10, value: { x: 0, y: 0, z: 7 }, status: 0 });
    acceptReadback(t, { receipt, token: 'pos', purpose: 'request' }, { at: 11, value: { x: 0, y: 0, z: 0 }, status: 0 });
    expect(t.s.job).toMatchObject({ phase: 'loading', previousEnd: undefined, check: undefined });
    maybeRereadOffsets(t, true);
    expect(t.s.queue.map((q) => q.token)).toEqual(JOB_PREP_TOKENS);
  });
});

describe('the proof at rest', () => {
  const read = (h: Harness, token: string) => h.session.request({ intent: 'read', tokens: [token] });
  const proof = (h: Harness) => h.session.state.values['pos']?.machine;
  async function proven() {
    const h = await jobHarness({ rxm: 1 });
    for (const token of ['mpo', 'pos', 'mpo']) { read(h, token); await h.run(300); }
    expect(proof(h)).toMatchObject({ x: 0, y: 0, z: 0 });
    return h;
  }

  it('is made by mpo, pos, mpo, and by nothing less', async () => {
    const h = await proven();
    read(h, 'pos');
    await h.run(300);
    expect(proof(h)).toBeUndefined();
  });

  it('a read between the three does not break it', async () => {
    const h = await jobHarness({ rxm: 1 });
    for (const token of ['mpo', 'unit', 'pos', 'coor', 'mpo']) { read(h, token); await h.run(300); }
    expect(proof(h)).toBeDefined();
  });

  it('ends with the next line that is not a read, and with a reset', async () => {
    const h = await proven();
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 }).allowed).toBe(true);
    await h.run(3000);
    expect(proof(h)).toBeUndefined();
    const reset = await proven();
    reset.device.resetBoard();
    await reset.run(2000);
    expect(proof(reset)).toBeUndefined();
  });

  it('a line that changes no offset and no position does not end it: the heartbeat Connect writes, line mode, a report (TO-1)', () => {
    const made = { mpo: { value: { x: 1 }, status: 0, at: 1 }, pos: { value: { x: 0 }, status: 0, at: 2, machine: { x: 1 } } };
    const s = { epoch: 1, values: made } as unknown as SessionState;
    const after = (effect: object) => withRestOffset(s, { type: 'noop' } as never, { state: s, effects: [{ kind: 'writeLine', line: '{"rt":{"hb":1}}', ...effect }] as never }).state;
    // The same values, so a check of an open file that runs meanwhile is not interrupted either.
    for (const intent of ['configureReports', 'lineMode', 'jobRuntime']) expect(after({ intent }).values).toBe(made);
    for (const intent of ['settingsWrite', 'jobLine', 'flash']) expect(after({ intent }).values['pos']?.machine).toBeUndefined();
    expect(after({ motion: { intent: 'jog' }, line: 'G1 X1' }).values['pos']?.machine).toBeUndefined();
  });

  it('is not made when the machine moved between the two reads, or one was refused', async () => {
    const state = (values: SessionState['values'], restReads?: SessionState['restReads']) => ({ epoch: 1, values, ...(restReads ? { restReads } : {}) }) as unknown as SessionState;
    const at = (x: number | null, status = 0) => ({ value: { x }, status, at: 1 }) as ReadValue;
    const first = at(1);
    const pos = at(5);
    const after = (mpo: ReadValue) => withRestOffset(state({ mpo: first, pos }, { mpo: first, pos }), { type: 'noop' } as never, { state: state({ mpo, pos }, { mpo: first, pos }), effects: [] }).state.values['pos']?.machine;
    expect(after(at(1))).toEqual({ x: 1 });
    expect(after(at(2))).toBeUndefined();
    expect(after(at(1, 100))).toBeUndefined();
  });
});
