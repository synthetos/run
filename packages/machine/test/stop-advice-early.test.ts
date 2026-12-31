/**
 * The first refused or missing answer to a stop's own M5 or M9 says at once that the outputs may be on: not only after
 * the rest was sent and waited for. The rest still goes out.
 */
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { describe, expect, it } from 'vitest';
import { gcode, loseOne } from './droppedPressHarness.ts';
import { jobHarness, runUntil, start, zigzag } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const CHANGE = ['G21 G90', 'M3 S1000', 'G1 X2 F600', 'T1 M6', 'G1 X0', 'M5', 'M30'].join('\n');
const MAY_BE_ON = "The spindle and coolant may still be on: use your E-stop or the controller's own stop.";
const CASES = ['M5', 'M9'].flatMap((line) => (['refused', 'lost'] as const).map((how) => [line, how] as const));

const PLACES: Readonly<Record<string, (h: Harness, line: string) => Promise<void>>> = {
  'at a tool change': async (h, line) => {
    await start(h, CHANGE);
    expect(await runUntil(h, () => h.session.state.job?.phase === 'outputsOff' && h.session.state.queue.some((q) => q.line === line), 20_000, 1)).toBe(true);
  },
  'in a running job': async (h) => {
    await start(h, zigzag(200));
    await h.run(500);
  },
  'with no job': async () => undefined,
};

describe.each(Object.keys(PLACES))('a stop %s', (place) => {
  it.each(CASES)('%s is %s: it says so before the stop has ended', async (line, how) => {
    const h = await jobHarness({ rxm: 1 });
    await PLACES[place]?.(h, line);
    if (how === 'lost') loseOne(h, (l) => l === line);
    else (h.device as TinyGEdgeNextModel).injectRefusal(new RegExp(`^${line}$`), 100, 1);
    const from = gcode(h).length;
    expect(h.session.stopJob()).toEqual({ allowed: true });
    const written = () => gcode(h).slice(from).includes(line);
    expect(await runUntil(h, written, 5000, 1)).toBe(true);
    // An answer is waited for 2 s.
    expect(await runUntil(h, () => h.session.state.notices.motion?.text === MAY_BE_ON, 2100, 1)).toBe(true);
    expect(h.session.snapshot).toMatchObject({ base: 'STOPPING_JOB', motion: { stopping: true, outputsUnconfirmed: true }, notices: { adviseEstop: true, motion: { kind: 'failed' } } });
    if (place !== 'with no job') expect(h.session.snapshot.job?.message).toBe(MAY_BE_ON);
    expect(await runUntil(h, () => h.session.state.motion === null, 12_000)).toBe(true);
    expect(gcode(h).slice(from).filter((l) => !l.startsWith('N'))).toEqual(['M5', 'M9', 'G90']);
    // The strip keeps these words before the Pause band by `outputsPending`.
    expect(h.session.snapshot.notices.motion).toMatchObject({ kind: 'failed', text: MAY_BE_ON, outputsPending: true });
  });
});
