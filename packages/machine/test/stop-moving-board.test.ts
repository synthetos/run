/**
 * The page is gone in the middle of a job and connects again while the board still runs what it has queued (bench 201,
 * run 6, 2026-12-31). The fake board reports its speed changing at the corners, as a real one does: that stops the
 * questions of the identification. One Stop job must still end with the spindle off.
 */
import { expect, it } from 'vitest';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { EN_APPROVED, jobHarness, runUntil, start } from './jobHarness.ts';
import { PORT } from './simTransport.ts';

const FB = 450.08;
const FIRST_BYTES = new Uint8Array([0x1b, 0x53, 0x0a]);
const ZIGZAG = ['G21 G90', 'M3 S1000', 'G0 X0 Y0', ...Array.from({ length: 150 }, (_, i) => `G1 X${i % 2 === 0 ? 10 : 0} Y${(i * 0.1).toFixed(1)} F300`), 'M30'].join('\n');

/** Cut off in the job, connected again `after` ms later, and one Stop job as soon as the questions have stopped. */
async function stopAfterCut(after: number) {
  const h = await jobHarness({
    device: { build: { fb: FB, fv: 0.97, hv: 8, layout: 10003 }, reportedRampMs: 500 },
    session: { manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map(b => ({ ...b, fb: FB })) } },
  });
  (h.device as TinyGEdgeNextModel).settings.setRam('jv', 4);
  await start(h, ZIGZAG);
  expect(await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 40, 200_000, 100)).toBe(true);
  const id = h.session.state.identity?.id ?? '';
  h.endpoint.disconnect();
  await h.run(after);
  h.session.acknowledgeLost();
  h.endpoint.reconnect();
  h.endpoint.hostWrite(FIRST_BYTES);
  await h.run(250);
  void h.session.connect(PORT, { interruptedJobs: new Set([id]) });
  await h.run(900);
  const stoppedAsking = h.session.state.probe?.stoppedByMotion === true && h.session.state.classification === null;
  expect(h.device.snapshot().spindle).not.toBe('off');
  h.session.stopJob();
  await h.run(5000);
  return { stoppedAsking, spindle: h.device.snapshot().spindle, reported: h.session.snapshot.live.spe, fault: h.session.snapshot.fault };
}

// `stoppedAsking` false is a Connect in the middle of a line: the speed does not change, and all questions are answered.
it.each([[400, false], [1310, true], [1345, true], [1800, true], [2045, true], [2290, true]])('connected %i ms after the cut (questions stopped: %s): one Stop job turns the spindle off', async (after, stoppedAsking) => {
  expect(await stopAfterCut(after)).toEqual({ stoppedAsking, spindle: 'off', reported: 0, fault: null });
}, 20_000);
