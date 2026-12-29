import { expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';

it.each([false, true])('Stop delivery follows the transport write (failure %s)', async failed => {
  const h = await jobHarness();
  await start(h, zigzag(30));
  await runUntil(h, () => h.session.snapshot.job?.phase === 'running');
  const before = writes(h).length;
  if (failed) h.transports.at(-1)!.writeError = new Error('unplugged');
  const delivered = h.session.stopJobWritten();
  expect(await delivered).toBe(!failed);
  expect(writes(h).slice(before, before + 1)).toEqual(failed ? [] : ['!']);
});
