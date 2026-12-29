import { expect, it } from 'vitest';
import { JOBS_RELEASE, jobHarness, load, writes, zigzag } from './jobHarness.ts';

it('a checked file must be unloaded before settings can be written on an idle board', async () => {
  const h = await jobHarness({ session: { release: { ...JOBS_RELEASE, settings: true } } });
  await load(h, zigzag(4));
  expect(h.session.snapshot.job?.phase).toBe('ready');
  const before = writes(h).length;
  const write = () => h.session.request({ intent: 'settingsWrite', key: 'xvm', value: 1234 });
  expect(write()).toMatchObject({ allowed: false, reason: 'Settings are written only while idle with no job loaded or armed.' });
  await h.run(500);
  expect(writes(h).slice(before)).not.toContain('{"xvm":1234}');
  expect(h.session.loadJob(null)).toEqual({ allowed: true });
  expect(write()).toEqual({ allowed: true });
  await h.run(500);
  expect(writes(h).slice(before)).toContain('{"xvm":1234}');
});
