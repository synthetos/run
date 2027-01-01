import { expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';

it.each([false, true])('Stop delivery follows the transport write (failure %s)', async failed => {
  const h = await jobHarness();
  await start(h, zigzag(30));
  await runUntil(h, () => h.session.snapshot.job?.phase === 'running');
  const before = writes(h).length;
  if (failed) h.transports.at(-1)!.writeError = new Error('unplugged');
  const delivered = h.session.stopWritten();
  expect(await delivered).toBe(!failed);
  expect(writes(h).slice(before, before + 1)).toEqual(failed ? [] : ['!']);
});

it('stopping during the recheck is the full stop, and its byte is confirmed', async () => {
  const h = await jobHarness();
  await start(h, zigzag(30));
  expect(h.session.snapshot.job?.phase).toBe('checking');
  const before = writes(h).length;
  expect(await h.session.stopWritten()).toBe(true);
  expect(writes(h).slice(before, before + 1)).toEqual(['!']);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'stopped', 3000)).toBe(true);
});

it('rejects delivery on loss during a write and records no further Stop byte on LOST', async () => {
  const h = await jobHarness();
  await start(h, zigzag(30));
  await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 5);
  const transport = h.transports.at(-1)!;
  const send = transport.writeLine.bind(transport);
  let finish!: (result: void) => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  transport.writeLine = async bytes => {
    await send(bytes);
    if (bytes[0] === 33) await pending;
  };
  const before = writes(h).length;
  const delivered = h.session.stopWritten();
  await runUntil(h, () => writes(h).length > before, 100);
  expect(writes(h).slice(before)).toEqual(['!']);
  h.endpoint.disconnect();
  await h.run(100);
  expect(h.session.snapshot.overlays).toContain('LOST');
  finish();
  expect(await delivered).toBe(false);
  const lost = writes(h).length;
  expect(await h.session.stopWritten()).toBe(false);
  expect(writes(h).slice(lost)).toEqual([]);
});

it('waits for both idle output-off writes before confirming the observer request', async () => {
  const h = await jobHarness();
  const before = writes(h).length;
  const result = h.session.stopWritten('spindleOffNow');
  await h.run(150);
  expect(writes(h).slice(before).map(line => line.trim())).toEqual(expect.arrayContaining(['M5', 'M9']));
  expect(await result).toBe(true);
});

it('never acknowledges a scoped release as written for an absent gesture',async()=>{
  const h=await jobHarness();
  const before=writes(h).length;
  const owner={pendantId:'a',n:1,gesture:42};
  expect(await h.session.stopWritten({intent:'feedhold',release:true,owner})).toBe(false);
  expect(writes(h).slice(before)).not.toContain('!');
});
