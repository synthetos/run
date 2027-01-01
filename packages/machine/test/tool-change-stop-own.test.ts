/**
 * Stop job at a tool change, before the card. A line that belongs to the stop is answered by the stop, not by the tool
 * change: when the stop's own M5 or M9 is refused or lost, the rest still goes out, the stop ends, and it says what is
 * known. The job's message says that the outputs may be on once at most, and not when the stop has turned them off.
 */
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { expect, it } from 'vitest';
import { gcode } from './droppedPressHarness.ts';
import { jobHarness, runUntil, start } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const FILE = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M5', 'M30'].join('\n');
const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
type How = 'refused' | 'lost';

/** The next `times` lines `line` fail. */
function failing(h: Harness, line: string, how: How, times: number): void {
  if (how === 'refused') return (h.device as TinyGEdgeNextModel).injectRefusal(new RegExp(`^${line}$`), 100, times);
  let left = times;
  const send = h.endpoint.hostWrite.bind(h.endpoint);
  h.endpoint.hostWrite = (bytes) => { if (new TextDecoder().decode(bytes).trim() !== line || left-- <= 0) send(bytes); };
}

/** Stop job is pressed while the change's `line` still waits to be written, or once it was written. Returns the G-code after it. */
async function stopped(line: string, how: How, times: number, when: 'before' | 'after'): Promise<{ h: Harness; lines: string[] }> {
  const h = await jobHarness({ rxm: 1 });
  await start(h, FILE);
  expect(await runUntil(h, () => h.session.state.job?.phase === 'outputsOff', 20_000, 1)).toBe(true);
  failing(h, line, how, times);
  const there = () => (when === 'before' ? h.session.state.queue : h.session.state.expected).some((e) => e.line === line);
  expect(await runUntil(h, there, 5000, 1)).toBe(true);
  const from = gcode(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null && h.session.state.job?.stopping === false, 12_000)).toBe(true);
  return { h, lines: gcode(h).slice(from) };
}

const LINES = ['M5', 'M9'].flatMap((line) => (['refused', 'lost'] as const).map((how) => [line, how] as const));

it.each(LINES)("the stop's own %s is %s: every closing line goes out, and the stop ends", async (line, how) => {
  const { h, lines } = await stopped(line, how, 1, 'before');
  expect(lines).toEqual(['M5', 'M9', 'G90']);
  const words = expect.stringContaining(MAY_BE_ON) as string;
  expect(h.session.state.job).toMatchObject({ phase: 'stopped', message: how === 'lost' ? 'The machine did not answer a command. Press Stop job, then acknowledge the fault.' : words });
  expect(h.session.state.notices).toMatchObject({ adviseEstop: true, motion: { kind: 'failed', text: words } });
});

it.each(LINES)("the change's own %s is %s, and the stop's too: the job says once that they may be on", async (line, how) => {
  const { h, lines } = await stopped(line, how, 2, 'after');
  expect(lines).toEqual(['M5', 'M9', 'G90']);
  expect(h.session.state.job?.message?.split(MAY_BE_ON)).toHaveLength(2);
  expect(h.session.state.notices.adviseEstop).toBe(true);
});

it.each(['M5', 'M9'])("the change's own %s is refused, and the stop's is taken: the job does not say that they may be on", async (line) => {
  const { h, lines } = await stopped(line, 'refused', 1, 'after');
  expect(lines).toEqual(['M5', 'M9', 'G90']);
  expect(h.session.state.job?.message).toContain('spindle and coolant off');
  expect(h.session.state.job?.message).not.toContain('may still be on');
});
