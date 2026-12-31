/** Resume while the live-override values are being read (bench 201: one Resume in 16 was refused for a read that changes nothing). */
import { describe, expect, it } from 'vitest';
import { onJobResume } from '../src/session/job.ts';
import { OVERRIDE_TOKENS, type OverrideMemory, type OverrideState } from '../src/session/overrides/model.ts';
import { EN_APPROVED, jobHarness, jobLines, runUntil, start, writes, zigzag } from './jobHarness.ts';
import { ready, tx, why, withJob } from './jobLayerHarness.ts';

const ANSWERING = 'The controller is still answering.';

/** A job started on a 450.06 board. */
async function started(text: string, breakpoints: readonly number[] = []) {
  const h = await jobHarness({
    device: { build: { fb: 450.06, fv: 0.97, hv: 8, layout: 10003 } },
    session: { manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map(b => ({ ...b, fb: 450.06 })) } },
  });
  await h.run(1500);
  await start(h, text, breakpoints);
  return h;
}

/** Paused by the person after `ranMs`. */
async function paused(ranMs = 1200) {
  const h = await started(zigzag(40));
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'running')).toBe(true);
  await h.run(ranMs);
  h.session.feedhold();
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'paused', 5000, 1)).toBe(true);
  return h;
}
type Paused = Awaited<ReturnType<typeof paused>>;
const open = (h: Paused) => h.session.state.expected.filter(e => !e.late && e.purpose !== 'job').map(e => e.token);
const resume = (h: Paused) => h.session.request({ intent: 'resume' });

describe('Resume and the override reads, on the wire', () => {
  it.each(OVERRIDE_TOKENS)('goes on at once while %s is being read', async token => {
    const h = await paused();
    expect(await runUntil(h, () => open(h).includes(token), 5000, 1)).toBe(true);
    const from = writes(h).length;
    expect(resume(h)).toEqual({ allowed: true });
    await h.run(1);
    expect(writes(h)[from]).toBe('~');
    // The other reads of the batch still go out, each after the answer before it, and no job line while one is owed.
    const rest = OVERRIDE_TOKENS.slice(OVERRIDE_TOKENS.indexOf(token) + 1).map(t => `{"${t}":null}`);
    // Only a new write is decoded: decoding all of them at every step made this test slow.
    let sent = from;
    expect(await runUntil(h, () => {
      const total = h.transports.at(-1)!.writes.length;
      if (total === sent) return false;
      sent = total;
      return jobLines(h, from).length > 0;
    }, 10_000, 1)).toBe(true);
    expect(open(h)).toEqual([]);
    expect(writes(h).slice(from + 1, from + 1 + rest.length)).toEqual(rest);
    expect(h.session.snapshot).toMatchObject({ base: 'RUNNING', fault: null, job: { phase: 'running' } });
  });

  it('goes on from a breakpoint while the feed is being read: no ~, and the next line only after the answer', async () => {
    const h = await started(zigzag(12), [9]);
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'breakpoint', 30_000)).toBe(true);
    expect(h.session.state.live.hold).toBe(0);
    expect(await runUntil(h, () => open(h).includes('mfo'), 5000, 1)).toBe(true);
    const from = writes(h).length;
    expect(resume(h)).toEqual({ allowed: true });
    expect(open(h)).toEqual(['mfo']);
    expect(jobLines(h, from)).toEqual([]);
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 30_000)).toBe(true);
    expect(writes(h).slice(from)).not.toContain('~');
    expect(jobLines(h, from)[0]).toMatch(/^N9 /);
  });

  it('goes on from a program stop without a hold while the feed is being read', async () => {
    const h = await started(['G21 G90', 'G0 X0 Y0', 'G1 X10 F3000', 'M0', 'G1 X0', 'M30'].join('\n'));
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'programStop', 30_000)).toBe(true);
    // The board holds at an M0. This ~ comes from outside Run: the hold ends, and Run's own stop stays.
    expect(h.session.state.live.hold).toBe(6);
    h.device.receive(126, false);
    expect(await runUntil(h, () => h.session.state.live.hold === 0, 5000)).toBe(true);
    expect(h.session.snapshot).toMatchObject({ base: 'PROGRAM_PAUSED', job: { phase: 'programStop' } });
    expect(await runUntil(h, () => open(h).includes('mfo'), 5000, 1)).toBe(true);
    const from = writes(h).length;
    expect(resume(h)).toEqual({ allowed: true });
    expect(open(h)).toEqual(['mfo']);
    expect(jobLines(h, from)).toEqual([]);
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 30_000)).toBe(true);
    expect(writes(h).slice(from)).not.toContain('~');
    expect(jobLines(h, from)[0]).toMatch(/^N5 G1 ?X0/);
  });

  it('reads no override values at a tool change, so none can be in the way', async () => {
    const h = await started(['G21 G90', 'G0 X0 Y0', 'G1 X10 F3000', 'T2 M6', 'G1 X0', 'M30'].join('\n'));
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange', 30_000, 1)).toBe(true);
    const from = writes(h).length;
    expect(open(h)).toEqual([]);
    await h.run(5000);
    const reads: readonly string[] = OVERRIDE_TOKENS.map(t => `{"${t}":null}`);
    expect(writes(h).slice(from).filter(w => reads.includes(w))).toEqual([]);
  });

  it('still waits for a change of the feed that is behind an open read, and for its answer', async () => {
    // Paused soon before the next reads: the values on hand are still fresh enough to take a change.
    const h = await paused(1700);
    expect(await runUntil(h, () => open(h).includes('mfo'), 1000, 1)).toBe(true);
    expect(h.session.setOverride({ channel: 'feed', percent: 120 })).toEqual({ allowed: true });
    // Only the read is owed: the change itself still sits in the queue.
    expect(open(h)).toEqual(['mfo']);
    expect(resume(h)).toMatchObject({ allowed: false, reason: ANSWERING });
    expect(await runUntil(h, () => open(h).includes('rt'), 2000, 1)).toBe(true);
    expect(resume(h)).toMatchObject({ allowed: false, reason: ANSWERING });
    expect(await runUntil(h, () => open(h).length === 0, 2000, 1)).toBe(true);
    expect(resume(h)).toEqual({ allowed: true });
  });
});

describe('Resume and the override reads, the guard', () => {
  const memory: OverrideMemory = { epoch: 1, since: 0, nextRead: 0, pending: null, error: null };
  const read = (token: string, purpose = 'request') => ({ token, purpose, late: false }) as OverrideState['expected'][number];
  const ask = async (expected: OverrideState['expected'], { hold = 6, phase = 'paused', overrides = memory as OverrideMemory | null } = {}) => {
    const s = await ready();
    const state = { ...withJob(s, { phase: phase as 'paused', stop: { kind: phase === 'breakpoint' ? 'breakpoint' : 'barrier', index: 1 } }), live: { ...s.live, hold }, expected, overrides: overrides ?? undefined } as OverrideState;
    return onJobResume(tx(state).t, { intent: 'resume' }, 0);
  };

  it('passes the eight reads only', async () => {
    expect((await ask([read('mfo')])).allowed).toBe(true);
    expect(why(await ask([read('hold', 'poll')]))).toBe(ANSWERING);
    expect(why(await ask([read('g54')]))).toBe(ANSWERING);
    expect(why(await ask([read('mfo'), read('g54')]))).toBe(ANSWERING);
    expect(why(await ask([read('rt', 'jobRuntime')]))).toBe(ANSWERING);
    // The same value read back after a write is not one of Run's own reads.
    expect(why(await ask([read('mfo', 'readback')]))).toBe(ANSWERING);
  });

  it('passes them only at a reported hold, and only with no change on its way', async () => {
    expect(why(await ask([read('mfo')], { hold: 0 }))).toBe(ANSWERING);
    expect(why(await ask([read('mfo')], { overrides: { ...memory, pending: '{"rt":{"mfo":1.2}}' } }))).toBe(ANSWERING);
    expect(why(await ask([read('mfo')], { overrides: { ...memory, next: { spindle: 80 } } }))).toBe(ANSWERING);
    expect(why(await ask([read('mfo')], { overrides: null }))).toBe(ANSWERING);
  });

  it.each(['breakpoint', 'programStop'])('passes them at a %s, held or not, and nothing else there', async (phase) => {
    expect((await ask([read('mfo')], { phase })).allowed).toBe(true);
    expect((await ask([read('mfo')], { hold: 0, phase })).allowed).toBe(true);
    expect(why(await ask([read('mfo'), read('stat', 'poll')], { hold: 0, phase }))).toBe(ANSWERING);
    expect(why(await ask([read('mfo')], { hold: 0, phase, overrides: { ...memory, pending: '{"rt":{"mfo":1.2}}' } }))).toBe(ANSWERING);
    expect(why(await ask([read('mfo')], { hold: 0, phase, overrides: { ...memory, next: { feed: 80 } } }))).toBe(ANSWERING);
  });

  it('still waits for them at a refused line and a tool change without a hold', async () => {
    for (const phase of ['refused', 'toolChange']) expect(why(await ask([read('mfo')], { hold: 0, phase }))).toBe(ANSWERING);
  });
});
