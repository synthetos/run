/**
 * Start right after a job that set a zero while it moved. Two waits come one after the other: the board saves the zero
 * once it rests, and hears nothing in that save (offsetSave.ts), and then Run reads where the file's zero is
 * (startReads.ts). Start is refused through both, and then the job runs.
 */
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { expect, it } from 'vitest';
import { confirmFor, jobHarness, load, runUntil, writes } from './jobHarness.ts';

/** It cuts in G55, moves it in motion, and the M30 takes the board back to G54. */
const MOVES_G55 = 'G21 G90\nG55\nG1 X3 F600\nG10 L2 P2 X1 Y2 Z3\nG1 X6\nM30';
const WAIT = 'Wait a moment.';

it.each([
  // The job that ends by itself is done only once the save is over.
  ['by itself', false, 'A job starts only while the machine is idle, with nothing in the way.'],
  ['with Stop job', true, WAIT],
] as const)('a zero saved late by a job that ends %s: Start waits for the save and then for the zero, and nothing is lost', async (_, stop, whileSaving) => {
  const h = await jobHarness({ rxm: 1, device: { offsetSaveMs: 33 } });
  const board = h.device as TinyGEdgeNextModel;
  const phase = () => h.session.state.job?.phase;
  const saving = () => h.session.state.offsetSave?.phase !== undefined;
  const start = () => h.session.startJob([], confirmFor(h));
  await load(h, MOVES_G55);
  expect(start()).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.live.machineClass === 'running', 5000, 1)).toBe(true);
  if (stop) expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => (stop ? phase() === 'stopped' : h.session.state.live.machineClass === 'end'), 30_000, 1)).toBe(true);

  const from = writes(h).length;
  const reasons = { save: new Set<string>(), read: new Set<string>() };
  let decision = start();
  for (let ms = 0; !decision.allowed; ms += 1) {
    reasons[saving() ? 'save' : 'read'].add(decision.reason);
    // What the page shows beside Start.
    if (decision.reason === WAIT) expect(h.session.snapshot.startReads).toBe('read');
    if (saving()) expect(writes(h)).toHaveLength(from);
    expect(ms).toBeLessThan(3000);
    await h.run(1);
    decision = start();
  }
  expect([...reasons.save]).toEqual([whileSaving]);
  expect([...reasons.read]).toContain(WAIT);

  expect(await runUntil(h, () => phase() === 'done', 30_000, 1)).toBe(true);
  await h.run(3000);
  expect(board.eepromLostBytes).toBe(0);
  expect(board.snapshot().machineState).not.toBe('alarm');
  expect(board.settings.eeprom).toMatchObject({ g55x: 1, g55y: 2, g55z: 3 });
  expect(h.session.state).toMatchObject({ fault: null, overlays: [], offsetSave: undefined });
});
