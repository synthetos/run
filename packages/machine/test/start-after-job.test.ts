/**
 * Start after a job: it waits for the three reads that say where zero is, like every press that starts motion
 * (press-after-job.test.ts), and goes before the others. Its own check then reads the board again (R3).
 */
import { expect, it } from 'vitest';
import { offsetsUnread } from '../src/session/zeroReads.ts';
import { INCHES, JOB, ended, isRead, positioned, waiting } from './afterJobHarness.ts';
import { confirmFor, runUntil, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const start = (h: Harness) => h.session.startJob([], confirmFor(h));
const phase = (h: Harness) => h.session.state.job?.phase;
const zeroRead = (h: Harness) => runUntil(h, () => !waiting(h) && positioned(h), 1000, 1);

it('is refused with "Wait a moment." until the zero is read, and never sent for a refused press', async () => {
  const h = await ended();
  const from = writes(h).length;
  let refused = 0;
  while (waiting(h)) {
    expect(start(h)).toMatchObject({ allowed: false, reason: 'Wait a moment.', remedy: '' });
    refused += 1;
    await h.run(1);
  }
  expect(refused).toBeGreaterThan(0);
  await h.run(3000);
  expect(writes(h).slice(from).every(isRead)).toBe(true);
  expect(phase(h)).toBe('done');
});

it('is taken at any moment of the other reads, and the job runs to its end', async () => {
  for (let after = 0; after <= 600; after += 20) {
    const h = await ended();
    await zeroRead(h);
    await h.run(after);
    expect(start(h), `${after} ms`).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) !== 'checking', 5000, 1)).toBe(true);
    expect(await runUntil(h, () => phase(h) === 'done', 60_000, 5), `${after} ms`).toBe(true);
  }
}, 120_000);

it('reads every offset again before the first line, and the board keeps its own values', async () => {
  const h = await ended(INCHES);
  // It cuts in G55 and the board is back in G54 (start-reads.test.ts).
  await runUntil(h, () => h.session.snapshot.startReads === null, 1000, 1);
  const from = writes(h).length;
  const at = h.clock.now();
  expect(start(h)).toEqual({ allowed: true });
  expect(await runUntil(h, () => phase(h) === 'running', 5000, 1)).toBe(true);
  const reads = writes(h).slice(from).filter(isRead);
  for (const token of ['unit', 'coor', 'ofs', 'g92', 'g54', 'g55', 'g59']) {
    expect(reads.filter((w) => w === `{"${token}":null}`), token).toHaveLength(1);
    expect(h.session.state.values[token]?.at, token).toBeGreaterThan(at);
  }
});

it('a stop during its check ends it at once, and the reads left out are taken again', async () => {
  const h = await ended(JOB);
  await zeroRead(h);
  const from = writes(h).length;
  expect(start(h)).toEqual({ allowed: true });
  expect(h.session.request({ intent: 'stopJob' })).toEqual({ allowed: true });
  await h.run(4000);
  expect(writes(h).slice(from).filter((w) => /^(G0|G1|N)/.test(w))).toEqual([]);
  expect(offsetsUnread(h.session.state)).toBe(false);
});
