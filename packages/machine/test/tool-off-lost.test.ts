/**
 * A tool change queues `unit`, `dist`, M5 and M9; a Resume queues its way back one line at a time. When the board does
 * not answer a read, what is queued behind it is dropped. The M5 and M9 must still go out (H74: the spindle is off
 * before anyone reaches in), and a dropped line of the way back is never taken for one that was sent.
 */
import { describe, expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const FILE = ['G20 G91', 'M3 S12000', 'M8', 'G1 X0.2 F20', 'T2 M6', 'G1 X-0.1', 'M5', 'M9', 'M30'].join('\n');
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const sent = (h: Harness, from: number) => writes(h).slice(from).map((w) => w.trim());
const outputs = (h: Harness, from: number) => sent(h, from).filter((w) => /^M[59]$/.test(w));

/** The board does not get the lines `lose` picks, so it never answers them. */
function losing(h: Harness, lose: (line: string) => boolean): void {
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (!lose(new TextDecoder().decode(bytes).trim())) send(bytes); };
}

/** The first `times` reads of `token` at the tool change are lost. */
function loseRead(h: Harness, token: string, times = 1): void {
  let left = times;
  losing(h, (line) => phase(h) === 'outputsOff' && line === `{"${token}":null}` && left-- > 0);
}

describe('the M5 and M9 of a tool change', () => {
  it.each(['unit', 'dist'])('go out when the %s read before them gets no answer, and the job can go on', async (token) => {
    const h = await jobHarness({ rxm: 1 });
    loseRead(h, token);
    const from = await start(h, FILE);
    expect(await runUntil(h, () => phase(h) === 'toolChange', 20_000)).toBe(true);
    expect(outputs(h, from)).toEqual(['M5', 'M9']);
    expect(h.session.state.job?.toolChange).toMatchObject({ units: 0, dist: 1 });
    expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
  });

  // The review's case, 2026-12-31: phase outputsOff without end, no card, no fault, and the spindle on.
  it('turn the spindle off, 15 s are more than enough', async () => {
    const h = await jobHarness({ rxm: 1 });
    loseRead(h, 'unit');
    const from = await start(h, 'G21 G90\nM3 S1000\nG1 X2 F600\nT1 M6\nM30');
    expect(await runUntil(h, () => phase(h) === 'toolChange', 15_000)).toBe(true);
    expect(outputs(h, from)).toEqual(['M5', 'M9']);
    await h.run(500);
    expect(h.session.snapshot.live.spe).toBe(0);
  });

  it('the card waits for the modes when they are lost again after M9', async () => {
    const h = await jobHarness({ rxm: 1 });
    loseRead(h, 'unit', 2);
    await start(h, FILE);
    expect(await runUntil(h, () => phase(h) === 'toolChange', 20_000)).toBe(true);
    expect(h.session.state.job?.toolChange).toMatchObject({ units: 0, dist: 1 });
  });

  it('a board that stays silent ends the job with the E-stop advice', async () => {
    const h = await jobHarness({ rxm: 1 });
    losing(h, () => phase(h) === 'outputsOff');
    const from = await start(h, FILE);
    expect(await runUntil(h, () => phase(h) === 'outputsOff', 20_000)).toBe(true);
    h.device.setReportSuppression(true);
    expect(await runUntil(h, () => phase(h) === 'failed', 6000)).toBe(true);
    expect(outputs(h, from)).toContain('M5');
    expect(h.session.snapshot.job?.message).toContain('The spindle and coolant may still be on');
    expect(h.session.state.notices.adviseEstop).toBe(true);
  });
});

it('Spindle off at the card, then Resume at once: the answer to M5 is not taken for a line of the way back', async () => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, FILE);
  expect(await runUntil(h, () => phase(h) === 'toolChange', 20_000)).toBe(true);
  await h.run(1000);
  const from = writes(h).length;
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
  expect(await runUntil(h, () => phase(h) === 'resuming', 1000, 1)).toBe(true);
  const { queue, writing, expected } = h.session.state;
  expect([...queue, writing, ...expected].some((e) => e?.line === 'M5')).toBe(true);
  expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
  expect(sent(h, from).filter((w) => /^M\d/.test(w))).toEqual(['M5', 'M9', 'M3 S12000', 'M8']);
});

describe('a line of the way back that is dropped with a lost read', () => {
  /** At the card, jogged away, with a Console read on the wire that gets no answer when line `at` of the way back is due. */
  async function dropped(at: string): Promise<{ h: Harness; from: number }> {
    const h = await jobHarness({ rxm: 1 });
    await start(h, FILE);
    expect(await runUntil(h, () => phase(h) === 'toolChange', 20_000)).toBe(true);
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 3, feed: 600 })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.motion === null, 10_000)).toBe(true);
    await h.run(1000);
    const from = writes(h).length;
    losing(h, (line) => line === '{"sys":null}');
    expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
    // Asked for during the last poll before the line: it goes on the wire first, and the line is queued behind it.
    const due = () => h.session.state.job?.resumeSteps.find((s) => !s.queued)?.line === at && h.session.state.job.confirmed === 1;
    expect(await runUntil(h, due, 10_000, 1)).toBe(true);
    expect(h.session.read(['sys'])).toEqual({ allowed: true });
    return { h, from };
  }

  it('M8 after the spindle was started again: M5 and M9 go out, and only then the card says the spindle is off', async () => {
    const { h, from } = await dropped('M8');
    expect(sent(h, from)).toContain('M3 S12000');
    expect(await runUntil(h, () => phase(h) === 'toolChange', 10_000, 1)).toBe(true);
    expect(outputs(h, from)).toEqual(['M5', 'M9']);
    expect(sent(h, from)).not.toContain('G1 X-0.1');
    await h.run(1000);
    expect(h.session.snapshot.live.spe).toBe(0);
    expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
  });

  it.each(['G53 G0 X5.08 Y0', 'G91 G20'])('%s: nothing after it is sent, and the job is back at the card', async (line) => {
    const { h, from } = await dropped(line);
    expect(await runUntil(h, () => phase(h) !== 'resuming', 10_000)).toBe(true);
    expect(phase(h)).toBe('toolChange');
    expect(sent(h, from)).not.toContain('G1 X-0.1');
    expect(sent(h, from).filter((w) => w.startsWith('M3'))).toEqual([]);
    // Resume does the whole way back again, the job's own units and distance mode included.
    await h.run(1000);
    const again = writes(h).length;
    expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 20_000)).toBe(true);
    expect(sent(h, again).filter((w) => /^G(53|90|91)/.test(w))).toEqual(['G90 G21', 'G53 G0 Z0', 'G53 G0 X5.08 Y0', 'G91 G20']);
  });
});
