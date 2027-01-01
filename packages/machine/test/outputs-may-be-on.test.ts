/** While Run has no answer that the spindle and coolant are off, the snapshot carries the sentence that says so (W-2). */
import { expect, it } from 'vitest';
import { snapshotOf, type SessionState } from '../src/index.ts';
import { noteOffTaken, OUTPUTS_MAY_BE_ON } from '../src/session/outputsDropped.ts';
import { jobHarness, start } from './jobHarness.ts';
import { connected } from './motionHarness.ts';

const idle = connected().state;
const words = (patch: Partial<SessionState>) => snapshotOf({ ...idle, ...patch }).outputsMayBeOn;
const said = (text: string) => ({ notices: { ...idle.notices, motion: { kind: 'failed' as const, text, at: 10 } } });

it('a stop that missed one says so, until the board has taken both M5 and M9 since', () => {
  const missed = said(OUTPUTS_MAY_BE_ON);
  expect(words({})).toBeUndefined();
  expect(words(said('Stopped.'))).toBeUndefined();
  expect(words(missed)).toBe(OUTPUTS_MAY_BE_ON);
  for (const offTaken of [{ M5: 11 }, { M9: 11 }, { M5: 11, M9: 10 }, { M5: 10, M9: 11 }]) expect(words({ ...missed, offTaken })).toBe(OUTPUTS_MAY_BE_ON);
  expect(words({ ...missed, offTaken: { M5: 11, M9: 11 } })).toBeUndefined();
});

it('a job that ended at a tool change says so too, and a stop that goes on', async () => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, 'G21 G90\nG1 X1 F600\nM30');
  const job = { ...h.session.state.job!, message: `The job ended. ${OUTPUTS_MAY_BE_ON}` };
  const off = { offTaken: { M5: 11, M9: 11 } };
  expect(words({ job })).toBe(OUTPUTS_MAY_BE_ON);
  expect(words({ job: { ...job, endedAt: null }, ...off })).toBeUndefined();
  expect(words({ job: { ...job, endedAt: 11 }, ...off })).toBe(OUTPUTS_MAY_BE_ON);
  expect(words({ job: { ...job, message: null } })).toBeUndefined();
});

it('only an M5 or M9 that the board took counts', () => {
  const t = { s: idle, set(patch: Partial<SessionState>) { this.s = { ...this.s, ...patch }; } };
  noteOffTaken(t, 'M5', 100, 1);
  noteOffTaken(t, 'G90', 0, 2);
  noteOffTaken(t, undefined, 0, 3);
  expect(t.s.offTaken).toBeUndefined();
  noteOffTaken(t, 'M5', 0, 4);
  noteOffTaken(t, 'M9', 0, 5);
  expect(t.s.offTaken).toEqual({ M5: 4, M9: 5 });
});
