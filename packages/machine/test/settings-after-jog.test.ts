import { expect, it } from 'vitest';
import { withSettingsWrites } from '@synthetos/safety';
import { JOBS_RELEASE, jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';

it.each([false, true])('EN accepts a verified setting after a jog with finished job loaded = %s', async finished => {
  const h = await jobHarness({ session: { release: withSettingsWrites(JOBS_RELEASE, 'staging') } });
  if (finished) {
    await start(h, zigzag(2));
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done')).toBe(true);
    await h.run(500);
  }
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toMatchObject({ allowed: true });
  await h.run(1200);
  expect(h.session.snapshot.job?.phase).toBe(finished ? 'done' : undefined);
  expect(h.session.snapshot.live.stat).toBe(3);
  const from = writes(h).length;
  expect(h.session.writeSetting('xvm', 1234).allowed).toBe(true);
  await h.run(500);
  expect(writes(h).slice(from)).toContain('{"xvm":1234}');
  expect(h.session.snapshot.settingWrite).toMatchObject({ outcome: 'verified', readBack: 1234 });
});
