/**
 * The held note from end to end, without a browser: the test board, the session, the settings read at connect and the
 * note. A spindle asked past the board's own top speed says so by name.
 */
import { expect, it } from 'vitest';
import { settingsReadGroups } from '@synthetos/schema';
import { EN_APPROVED, jobHarness, runUntil, start, zigzag } from '../../../packages/machine/test/jobHarness.ts';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { LiveReadout } from '../src/live/readout.ts';
import type { LiveView } from '../src/workspace/model.ts';
import { heldWords } from '../src/workspace/views/overrideNote.ts';

it('a spindle past the board\'s top speed is held at its highest speed', async () => {
  const h = await jobHarness({
    device: { build: { fb: 450.07, fv: 0.97, hv: 8, layout: 10003 }, eeprom: { __layout: 10003, p1csh: 12000 } },
    session: { manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map((b) => ({ ...b, fb: 450.07 })) } },
  });
  const readout = new LiveReadout({
    read: (tokens) => { h.session.read(tokens); return Promise.resolve({ ok: true }); },
    drift: () => Promise.resolve(), resolveDrift: () => Promise.resolve(),
    store: memoryDeviceSafety(), now: () => new Date(0), onChange: () => {},
  });
  await runUntil(h, () => { readout.onSnapshot(h.session.snapshot); return settingsReadGroups('tinyg-en').every((g) => h.session.snapshot.values[g.token] !== undefined); }, 10_000);
  readout.onSnapshot(h.session.snapshot);
  for (let i = 0; i < 20 && readout.phase.kind === 'reading'; i++) await new Promise((done) => { setTimeout(done, 1); });
  expect(readout.phase.kind).toBe('recorded');

  await start(h, `M3 S10000\n${zigzag(200)}`);
  await runUntil(h, () => h.session.snapshot.job?.phase === 'running');
  await h.run(1500);
  expect(h.session.setOverride({ channel: 'spindle', percent: 150 })).toEqual({ allowed: true });
  await h.run(2500);
  const s = h.session.snapshot;
  expect(s.overrides?.spindle).toMatchObject({ requested: 150, capped: true });
  expect(s.live).toMatchObject({ spe: 1, sps: 12000 });
  const view = { message: { snapshot: s }, apply: { kind: 'idle' }, readout: { phase: readout.phase, settings: readout.settings } } as unknown as LiveView;
  // This board has no counter-clockwise range: the clockwise one still names the limit.
  expect(readout.settings).toMatchObject({ p1csh: 12000, p1wsh: 0 });
  expect(heldWords('spindle', view, s)).toBe('Held at its highest speed');
});
