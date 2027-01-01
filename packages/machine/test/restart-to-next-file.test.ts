/**
 * One way through what a restart leaves behind: a file in G55 with a tool change, a zero set in the wrong system first,
 * the new zero at the tool change, and the travel check of the next file, which is in G54 again. The board still prints
 * the first job's `ofs` then. Each rule has its own tests; here they have to agree on the same zeros.
 */
import { beforeAll, expect, it } from 'vitest';
import { loseOne } from './droppedPressHarness.ts';
import { confirmFor, load, runUntil, writes } from './jobHarness.ts';
import { at, connected, count, cutting, done, open, restarted, setPosition, setZero } from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';

/** The tool is changed between two cuts to Z-1; G43.1 before the change is the old tool's length and ends with G49. */
const IN_G55 = [
  'G21 G90 G55', 'G43.1 Z2', 'G0 Z5', 'G0 X2 Y2', 'G1 Z-1 F300', 'G1 X4', 'G0 Z5', 'G49',
  'T1 M6', 'S1000 M3', 'G0 X6 Y2', 'G0 Z1', 'G1 Z-1 F300', 'G0 Z1', 'M5', 'M30',
].join('\n');

const press = (h: Harness) => h.session.startJob([], confirmFor(h));
const jog = (h: Harness, axis: 'x' | 'y' | 'z', distanceMm: number, way: 1 | -1 = 1) => done(h, { intent: 'jog', axes: { [axis]: way }, distanceMm, feed: 1000 }, 2500);

/** The lowest machine Z from here to the end of the job. */
async function lowest(h: Harness): Promise<number> {
  let low = Infinity;
  expect(await runUntil(h, () => { low = Math.min(low, at(h, 2)); return h.session.state.job?.phase === 'done'; }, 60_000)).toBe(true);
  return low;
}

/** After a restart: G54 zeroed at X 3, Z 30 by mistake, then G55 at X 8, Z 30, which is what the file asked for. */
async function zeroedInBoth(): Promise<Harness> {
  const { h } = await connected();
  await cutting(h);
  await restarted(h);
  await setPosition(h);
  await jog(h, 'z', 30);
  await jog(h, 'x', 3);
  await load(h, IN_G55);
  const asked = { text: 'The board restarted. Set X, Y and Z zero in G55 again.', systems: [2], axes: ['x', 'y', 'z'] };
  expect(count(h).start).toEqual(asked);

  await setZero(h);
  expect(count(h)).toMatchObject({ zeros: open('restart', undefined, [2, 3, 4, 5, 6]), start: asked });
  expect(press(h)).toMatchObject({ allowed: false, reason: asked.text });

  const lost = loseOne(h, (line) => line === 'G55');
  await done(h, { intent: 'selectCoordSystem', system: 2 }, 8000);
  expect(lost.lost).toBe(true);
  expect(h.session.snapshot.notices.change?.text).toBe('G55 was not selected. Press again.');
  await done(h, { intent: 'selectCoordSystem', system: 2 });
  await jog(h, 'x', 5);
  await setZero(h);
  expect(count(h).start).toBeNull();
  return h;
}

let h: Harness;
beforeAll(async () => { h = await zeroedInBoth(); });

it('the file in G55 cuts by the zeros set for it, and the next file in G54 is checked at the zero of G54', async () => {
  expect(press(h)).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 60_000)).toBe(true);
  await h.run(1000);

  // The file left Z at 37 (zero 30, Z5, 2 of tool length). The new tool touches the work 4 mm lower.
  await jog(h, 'z', 4, -1);
  expect(at(h, 2)).toBeCloseTo(33, 2);
  const before = writes(h).length;
  await done(h, { intent: 'setWorkZero', axes: ['z'] }, 3000);
  expect(writes(h).slice(before).filter((line) => line.startsWith('G10'))).toEqual(['G10 L20 P2 Z0']);
  const answer = h.session.resumeChecked({ intent: 'resume' });
  await h.run(5);
  expect(await answer).toEqual({ allowed: true });
  expect(await lowest(h)).toBeCloseTo(32, 1);
  await h.run(4000);

  // G54 is at X 3: X 146 is machine 149, and X 148 is 1 mm past the travel of 150.
  await load(h, 'G21 G90 G54\nG1 X146 Z5 F600\nM30');
  expect(h.session.snapshot.job?.report?.travel).toEqual({ block: null, confirm: null });
  expect(count(h).start).toBeNull();
  await load(h, 'G21 G90 G54\nG1 X148 Z5 F600\nM30');
  expect(h.session.snapshot.job?.report?.travel?.confirm?.past).toMatchObject({ axis: 'X', reach: 151, limit: 150 });
});
