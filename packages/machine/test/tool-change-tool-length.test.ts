/**
 * A file that changes what the Z zero of a tool change stands for (SAFETY H74): G43.1 or G49 with another tool length,
 * or a G10 that writes the zeroed offset. The next cut would be off by the difference, so Resume is refused. What
 * leaves the depth as it was goes on, and the board cuts 1 mm below the touch.
 */
import { describe, expect, it } from 'vitest';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const CUT = ['G0 X2 Y2', 'G0 Z1', 'G1 Z-1 F300', 'G0 Z1'];
const file = (before: readonly string[], after: readonly string[]) => ['G21 G90', ...before, 'T1 M6', 'S1000 M3', ...after, 'M5', 'M30'].join('\n');
const at = (h: Harness, axis: number) => h.device.snapshot().position[axis] as number;

/** At the tool change, G54 Z was machine -10; the new tool touches the work at -5 and Z is zeroed there. */
async function zeroed(text: string, board: readonly string[]): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 Z-10', ...board]) for (const byte of new TextEncoder().encode(`${line}\n`)) h.device.receive(byte, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  await start(h, text);
  expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 30_000)).toBe(true);
  await h.run(1000);
  expect(h.session.request({ intent: 'jog', axes: { z: -1 }, distanceMm: 5, feed: 300 })).toEqual({ allowed: true });
  await h.run(4000);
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

describe('refused, and nothing is sent', () => {
  const tool = (line: number) => `line ${line} of the file changes the tool length after the tool change`;
  const offset = (line: number) => `line ${line} of the file sets the G54 offset after the tool change`;
  it.each([
    { label: 'G49 takes the old tool length away (3 mm too deep)', before: ['G43.1 Z3'], after: ['G49', ...CUT], board: [], why: tool(5) },
    { label: 'G49 takes one away that the board had before Start', before: [], after: ['G49', ...CUT], board: ['G43.1 Z3'], why: tool(4) },
    { label: 'G43.1 with a shorter tool (2 mm too deep)', before: ['G43.1 Z3'], after: ['G43.1 Z1', ...CUT], board: [], why: tool(5) },
    { label: 'G43.1 below zero (3 mm too deep)', before: [], after: ['G43.1 Z-3', ...CUT], board: [], why: tool(4) },
    { label: 'G43.1 (3 mm too high)', before: [], after: ['G43.1 Z3', ...CUT], board: [], why: tool(4) },
    { label: 'G10 L2 puts the old zero back (5 mm too deep)', before: [], after: ['G10 L2 P1 Z-10', ...CUT], board: [], why: offset(4) },
    { label: 'G10 L20 at another height (4 mm too deep)', before: [], after: ['G0 Z5', 'G10 L20 P1 Z9', ...CUT], board: [], why: offset(5) },
    { label: 'G10 L20 as the first line (5 mm too high)', before: [], after: ['G10 L20 P1 Z0', ...CUT], board: [], why: offset(4) },
  ])('$label', async ({ before, after, board, why }) => {
    const h = await zeroed(file(before, after), board);
    const sent = writes(h).length;
    expect(await resumed(h)).toMatchObject({ allowed: false, reason: `The work offsets changed at the tool change and the rest of the job cannot be checked again: ${why}.` });
    await h.run(1000);
    expect(writes(h).slice(sent).filter((l) => /^(N|G|M|T)/.test(l))).toEqual([]);
    expect(h.session.state.job?.phase).toBe('toolChange');
  });
});

describe('the depth stays: the job goes on and cuts 1 mm below the touch', () => {
  it.each([
    { label: 'G49 with no tool length, the safety line of many files', before: [], after: ['G40 G49 G80', ...CUT] },
    { label: 'the same G43.1 again', before: ['G43.1 Z3'], after: ['G43.1 Z3', ...CUT] },
    { label: 'G43.1 before the change only', before: ['G43.1 Z3'], after: CUT },
    { label: 'G10 for another system', before: [], after: ['G10 L2 P2 Z-10', ...CUT] },
    { label: 'G10 in X only', before: [], after: ['G10 L2 P1 X0', ...CUT] },
    { label: 'G10 L20 that says where the tool is', before: [], after: ['G0 Z5', 'G10 L20 P1 Z5', ...CUT] },
    { label: 'G49 after the last cut', before: ['G43.1 Z3'], after: [...CUT, 'G49', 'G0 X1'] },
  ])('$label', async ({ before, after }) => {
    const h = await zeroed(file(before, after), []);
    expect(await resumed(h)).toEqual({ allowed: true });
    let low = Infinity;
    expect(await runUntil(h, () => {
      if (at(h, 0) > 1.99) low = Math.min(low, at(h, 2));
      return h.session.state.job?.phase === 'done';
    }, 60_000)).toBe(true);
    expect(low).toBeCloseTo(-6, 1);
  });
});
