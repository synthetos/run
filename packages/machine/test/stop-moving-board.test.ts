/**
 * The page is gone in the middle of a job and connects again while the board still runs what it has queued (bench 201,
 * run 6, 2026-12-31). The fake board reports its speed changing at the corners, as a real one does: that stops the
 * questions of the identification. One Stop job must still end with the spindle off.
 */
import { expect, it } from 'vitest';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { EN_APPROVED, jobHarness, runUntil, start, writes } from './jobHarness.ts';
import { PORT } from './simTransport.ts';

const FB = 450.08;
const FIRST_BYTES = new Uint8Array([0x1b, 0x53, 0x0a]);
const ZIGZAG = ['G21 G90', 'M3 S1000', 'G0 X0 Y0', ...Array.from({ length: 150 }, (_, i) => `G1 X${i % 2 === 0 ? 10 : 0} Y${(i * 0.1).toFixed(1)} F300`), 'M30'].join('\n');

/** Cut off in the job, connected again `after` ms later, and one Stop job as soon as the questions have stopped. */
async function stopAfterCut(after: number, jv: number) {
  const h = await jobHarness({
    device: { build: { fb: FB, fv: 0.97, hv: 8, layout: 10003 }, reportedRampMs: 500 },
    session: { manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map(b => ({ ...b, fb: FB })) } },
  });
  (h.device as TinyGEdgeNextModel).settings.setRam('jv', jv);
  await start(h, ZIGZAG);
  expect(await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 40, 200_000, 100)).toBe(true);
  const id = h.session.state.identity?.id ?? '';
  h.endpoint.disconnect();
  await h.run(after);
  h.session.acknowledgeLost();
  h.endpoint.reconnect();
  h.endpoint.hostWrite(FIRST_BYTES);
  await h.run(250);
  void h.session.connect(PORT, { interruptedJobs: new Map([[id, null]]) });
  await h.run(900);
  const stoppedAsking = h.session.state.probe?.stoppedByMotion === true && h.session.state.classification === null;
  expect(h.device.snapshot().spindle).not.toBe('off');
  h.session.stopJob();
  let toM5 = 0;
  while (toM5 < 5000 && !writes(h).includes('M5')) {
    await h.run(10);
    toM5 += 10;
  }
  await h.run(1000);
  const s = h.session.snapshot;
  return { toM5, stoppedAsking, fault: s.fault?.cause, end: { spindle: h.device.snapshot().spindle, reported: s.live.spe, base: s.base, overlays: s.overlays } };
}

const OFF = { spindle: 'off', reported: 0, base: 'CONNECTED_UNKNOWN' };

// `asked` is a Connect in the middle of a line: the speed does not change, and all questions are answered.
it.each([
  [3, 400, 'asked'], [3, 1800, 'stopped'], [3, 2045, 'stopped'], [3, 2350, 'stopped'],
  [4, 400, 'asked'], [4, 1310, 'stopped'], [4, 1345, 'stopped'], [4, 1800, 'stopped'], [4, 2045, 'stopped'], [4, 2350, 'stopped'],
])('jv %i, connected %i ms after the cut (the questions are %s): one Stop job turns the spindle off', async (jv, after, questions) => {
  const { toM5, stoppedAsking, fault, end } = await stopAfterCut(after, jv);
  expect({ stoppedAsking, fault, end }).toEqual({ stoppedAsking: questions === 'stopped', fault: undefined, end: { ...OFF, overlays: ['UNKNOWN'] } });
  expect(toM5).toBeLessThan(600);
}, 20_000);

// At jv 3 a late answer to a line of the cut job can hold nothing at all: the unexpected response of §4.4.
it.each([1310, 1345])('jv 3, connected %i ms after the cut, with a late answer to a job line: the FAULT stays, the spindle goes off', async after => {
  const { toM5, fault, end } = await stopAfterCut(after, 3);
  expect({ fault, end }).toEqual({ fault: 'unexpectedResponse', end: { ...OFF, overlays: ['FAULT', 'UNKNOWN'] } });
  expect(toM5).toBeLessThan(1500);
}, 20_000);
