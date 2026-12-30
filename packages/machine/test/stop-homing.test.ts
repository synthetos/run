import { RESET_AFTER_INTERRUPTED_HOME } from '@synthetos/safety';
import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { writes } from './jobHarness.ts';
import { PORT } from './simTransport.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';

it('retains the stat answer behind an interrupted Z search and never trusts its fictitious endpoint', async () => {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb }, missingHomeSwitch: 'z', holdDecelMs: 446 },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { zsn: 0, zsx: 1, zsv: 400, ztm: 78, ztn: 0, zlb: 2 },
  });
  h.session.read(['z']);
  await h.run(300);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(2500);
  const mark = writes(h).length;
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(900);
  const s = h.session.snapshot;
  expect(h.model.snapshot().motors[2]).toBeLessThan(20);
  expect(h.model.snapshot().position[2]).toBe(80);
  expect(s.fault).toBeNull();
  expect(s.notices.change?.text).toBe('The machine is not homed: home again before relying on positions.');
  expect(s.live.stat).toBe(5);
  expect(s.interruptedRest).toBe(false);
  expect(droView(s, 0).axes.find(a => a.axis === 'z')?.machine).toBeNull();
  expect(writes(h).slice(mark).filter(line => line === '!')).toEqual(['!']);
  const beforeFault = writes(h).length;
  await h.run(3500);
  expect(h.session.snapshot.fault?.cause).toBe('stopNotConfirmed');
  expect(h.session.snapshot.fault?.detail).toBe('Stop not confirmed: use your E-stop. Homing failed. ' + RESET_AFTER_INTERRUPTED_HOME);
  // SAFETY §3 requires a separate feedhold on entry to FAULT.
  expect(writes(h).slice(beforeFault).filter(line => line === '!')).toEqual(['!']);
  expect(writes(h).slice(mark)).not.toContain('%');
  expect(h.model.snapshot().plannerAvailable).toBe(31);
  expect(h.session.ackFault()).toEqual({ allowed: true });
  await h.run(400);
  const refused = h.session.snapshot;
  expect(refused.overlays).toContain('FAULT');
  expect(refused.live.interruptedHome).toEqual(['z']);
  expect(refused.notices.ackFaultRefused).toBe('hold is 0 and the planner has 31 of 32 buffers free: the board has not stopped');
  expect((await h.session.disconnect()).allowed).toBe(true);
  h.model.resetBoard();
  void h.session.connect(PORT, { interruptedHomes: new Map([[refused.identity!.id ?? '', ['z']]]) });
  await h.run(3000);
  expect(h.session.snapshot.base).toBe('CONNECTED_UNKNOWN');
  expect(h.session.snapshot.live.interruptedHome).toEqual(['z']);
  expect(h.session.request({ intent: 'positionVerify' }).allowed).toBe(false);
  expect(droView(h.session.snapshot, 0).axes.find(a => a.axis === 'z')?.machine).toBeNull();
});

it.each(['disconnect', 'stop'])('ends the failed latch at stat 5 before %s', async action => {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb }, lostZLatch: true, holdDecelMs: 446 },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { zsn: 1, zsx: 0, zsv: 400, ztm: 78, ztn: 0, zlb: 2 },
  });
  h.session.read(['z']);
  await h.run(300);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(3500);
  const s = h.session.snapshot;
  expect(s.live.stat).toBe(5);
  expect(s.notices.change).toMatchObject({ kind: 'failed', text: 'Homing failed on Z. Check the home switch and its wiring.' });
  expect(s.base).toBe('CONNECTED_UNKNOWN');
  expect(s.live.interruptedHome).toEqual(['z']);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toMatchObject({ allowed: false, remedy: expect.stringContaining('Reset or power-cycle the controller') });
  if (action === 'stop') {
    expect(h.session.stopJob().allowed).toBe(true);
    await h.run(3500);
    expect(h.session.snapshot.base).not.toBe('STOPPING_JOB');
  } else expect((await h.session.disconnect()).allowed).toBe(true);
});

// 450.08 candidate: expected from firmware code, pending bench confirmation.
it('450.08 retires the interrupted block at the actual stop position without granting homing trust', async () => {
  const fb = 450.08;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb }, missingHomeSwitch: 'z', holdDecelMs: 446 },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { zsn: 0, zsx: 1, zsv: 400, ztm: 78, ztn: 0, zlb: 2 },
  });
  h.session.read(['z']);
  await h.run(300);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(2500);
  const mark = writes(h).length;
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(900);
  expect(h.session.log().some(e => e.dir === 'rx' && e.text.includes('240') && e.text.includes('Homing error'))).toBe(true);
  await h.run(3500);
  const s = h.session.snapshot;
  expect(h.model.snapshot().position[2]).toBeCloseTo(h.model.snapshot().motors[2]!, 2);
  expect(h.model.snapshot().plannerAvailable).toBe(32);
  expect(s.live).toMatchObject({ stat: 3, hold: 0, interruptedHome: ['z'] });
  expect(s.interruptedRest).toBe(true);
  expect(s.fault).toBeNull();
  expect(s.base).toBe('CONNECTED_UNKNOWN');
  expect(s.notices.homedAxes).not.toContain('z');
  expect(writes(h).slice(mark)).not.toContain('~');
});
