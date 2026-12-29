import { PageWatch } from '../src/session/pageWatch.ts';
import { expect, it, vi } from 'vitest';
import { jobHarness, start, zigzag, writes } from './jobHarness.ts';

it('T-S65 visible silence stops feeding even when the board keeps answering', async () => {
  const h = await jobHarness();
  const pulse = h.session.watchPage();
  const epoch = h.session.snapshot.epoch;
  pulse(epoch, 1, true);
  await h.run(6000);
  expect(h.session.snapshot.fault).toBeNull();
  await start(h, zigzag(50));
  await h.run(3000);
  pulse(epoch - 1, 2, false);
  pulse(epoch, 1, false);
  await h.run(2010);
  expect(h.session.snapshot.fault).toMatchObject({ cause: 'pageSilent', kind: 'liveness' });
  expect(h.session.snapshot.job?.message).toBe('The job ended. The page stopped responding for 5 s during the job.');
  expect(writes(h)).toContain('!');
  expect(h.session.stopJob().allowed).toBe(true);
});

it('hidden suspends only the page deadline and returning restarts it', async () => {
  const h = await jobHarness();
  const pulse = h.session.watchPage();
  const epoch = h.session.snapshot.epoch;
  pulse(epoch, 1, false);
  await start(h, zigzag(80));
  await h.run(5500);
  expect(h.session.snapshot.fault).toBeNull();
  pulse(epoch, 2, true);
  await h.run(4500);
  pulse(epoch, 3, true);
  await h.run(1000);
  expect(h.session.snapshot.fault).toBeNull();
  pulse(epoch, 4, false);
  await h.run(100);
  expect(h.session.snapshot.fault).toBeNull();
});


it('a late burst cannot conceal expiry even if the timer task has not run', () => {
  let now = 0;
  let timer = () => {};
  const faults: number[] = [];
  const watch = new PageWatch({ now: () => now, setTimeout: fn => { timer = fn; return 1; }, clearTimeout: () => {} }, at => faults.push(at));
  watch.sync(1, true);
  now = 4999;
  timer();
  expect(faults).toEqual([]);
  now = 5000;
  for (let seq = 1; seq <= 10; seq++) watch.pulse(1, seq, true);
  expect(faults).toEqual([5000]);
  watch.sync(2, true);
  watch.pulse(1, 11, false);
  now += 5001;
  watch.check();
  expect(faults).toEqual([5000, 10001]);
});

it('the deadline reached inside a transition before the first line stops that very write', async () => {
  const h = await jobHarness();
  const pulse = h.session.watchPage();
  pulse(h.session.snapshot.epoch, 1, true);
  const original = h.clock.now.bind(h.clock);
  let stalled = false;
  vi.spyOn(h.clock, 'now').mockImplementation(() => {
    if (h.session.state.expected.some(line => line.purpose === 'job')) stalled = true;
    return original() + (stalled ? 5000 : 0);
  });
  const mark = await start(h, zigzag(10));
  for (let i = 0; !stalled && i < 100; i++) await h.run(10);
  expect(stalled).toBe(true);
  expect(writes(h).slice(mark).filter(line => /^N\d/.test(line))).toEqual([]);
  expect(h.session.snapshot.fault?.cause).toBe('pageSilent');
});
