/** Bench 201 (P1-1): the link goes in the middle of a line, or comes back while the queue still runs. */
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** What the worker writes to every port before the session asks anything: ESC, S and a line end (bootloaderLink.ts). */
const FIRST_BYTES = new Uint8Array([0x1b, 0x53, 0x0a]);

/** A cut 3 ms after an answer leaves half a line in the board's buffer; 300 ms later it falls between two lines. */
async function cutAt(afterMs: number, restMs: number, jv = 3): Promise<{ h: Harness; again: (check: boolean) => Promise<void> }> {
  const h = await jobHarness();
  (h.device as TinyGEdgeNextModel).settings.setRam('jv', jv);
  await start(h, `M3 S1000\n${zigzag(200)}`);
  expect(await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 10)).toBe(true);
  await h.run(afterMs);
  const id = h.session.state.identity?.id ?? '';
  h.endpoint.disconnect();
  await h.run(restMs);
  h.session.acknowledgeLost();
  h.endpoint.reconnect();
  const again = async (check: boolean) => {
    if (check) h.endpoint.hostWrite(FIRST_BYTES);
    await h.run(250);
    void h.session.connect(PORT, { interruptedJobs: new Map([[id, null]]) });
    await h.run(3000);
  };
  return { h, again };
}

function expectTheQuestion(h: Harness, spe: number): void {
  expect(h.session.snapshot.primaryOverlay).toBe('UNKNOWN');
  expect(h.session.snapshot.live).toMatchObject({ interruptedJob: true, spe });
}

it('a half line is ended by the first bytes, so the cut-off question comes at once', async () => {
  const { h, again } = await cutAt(3, 600_000);
  await again(true);
  expectTheQuestion(h, 1);
});

it('a half line that joins the first question gives only a Pause, and the next connection asks', async () => {
  const { h, again } = await cutAt(3, 600_000);
  await again(false);
  expect(h.session.snapshot).toMatchObject({ base: 'IDENTIFYING', primaryOverlay: 'ORPHANED_MOTION', identity: null });
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(4000);
  expect(writes(h)).toEqual(['{sr:null}', '!']);
  await h.session.disconnect();
  await again(true);
  // Nothing reached the spindle: it still turns, and the question says so.
  expectTheQuestion(h, 1);
});

it('a link that returns before the board has read every line sent: a fault pauses it, and Stop job is the way out', async () => {
  const { h, again } = await cutAt(300, 500);
  await again(true);
  // The board answers a line of the old page, which this session never sent. At jv 3 that answer is empty: it could
  // be the answer to a line of ours, so it stays unexpected.
  expect(h.session.snapshot).toMatchObject({ primaryOverlay: 'FAULT', fault: { cause: 'unexpectedResponse' } });
  expect(writes(h).at(-1)).toBe('!');
  // Paused with moves left, a fault is not cleared, and nothing but the two reads is sent.
  expect(h.session.ackFault().allowed).toBe(true);
  await h.run(4000);
  expect(h.session.snapshot).toMatchObject({ primaryOverlay: 'FAULT', live: { spe: 1 }, notices: { ackFaultRefused: expect.stringContaining('the board is paused with moves waiting') } });
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(4000);
  expect(writes(h)).toEqual(expect.arrayContaining(['%', 'M5', 'M9']));
  expect(h.session.snapshot.notices.ackFaultRefused, 'it spoke of the board before the stop').toBeUndefined();
  expect(h.session.snapshot.primaryOverlay).toBe('FAULT');
  expect(h.session.ackFault().allowed).toBe(true);
  await h.run(4000);
  expectTheQuestion(h, 0);
});

it('the same at jv 4, where the old answers hold only `n`: no fault, and Stop job ends the moves and the spindle', async () => {
  const { h, again } = await cutAt(300, 500, 4);
  await again(true);
  expect(h.session.snapshot.fault).toBeNull();
  expect(h.session.snapshot.primaryOverlay).toBe('ORPHANED_MOTION');
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(6000);
  expect(writes(h)).toEqual(expect.arrayContaining(['%', 'M5', 'M9']));
  expectTheQuestion(h, 0);
});

it('a link that returns while the queue still runs: Stop job ends the moves and the spindle, then the question comes', async () => {
  const { h, again } = await cutAt(300, 9000);
  await again(true);
  expect(h.session.snapshot.primaryOverlay).toBe('ORPHANED_MOTION');
  expect(h.session.snapshot.live.interruptedJob).toBe(true);
  expect(h.session.stopJob().allowed).toBe(true);
  expect(await runUntil(h, () => !h.session.snapshot.overlays.includes('ORPHANED_MOTION'))).toBe(true);
  await h.run(2000);
  expect(writes(h)).toContain('M5');
  expectTheQuestion(h, 0);
});
