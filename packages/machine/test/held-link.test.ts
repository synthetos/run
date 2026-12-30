import { expect, it } from 'vitest';
import { JOBS_RELEASE_NO_FI } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED } from './probeHarness.ts';
import { harness } from './sessionHarness.ts';
import { PORT, shown } from './simTransport.ts';

// Bench batch 8c, 450.07. The previous sender filled the planner and the
// input buffers. No reset occurs between that sender and the new session.
it('keeps a silent hold with queued lines unclassified on reconnect', async () => {
  const fb = 450.07;
  const h = harness('en', {
    device: { start: 'ready', build: { ...BUILD_450_02, fb } },
    session: { release: JOBS_RELEASE_NO_FI, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
  });
  const send = (line: string) => h.endpoint.hostWrite(new TextEncoder().encode(line));
  for (let n = 1; n <= 36; n++) {
    send('N' + n + ' G1 X' + n + ' F30\n');
    await h.run(15);
  }
  send('!');
  await h.run(1000);
  const held = h.device.snapshot();
  expect(held.stat).toBe(6);
  expect(held.hold).not.toBe(0);
  expect(held.plannerAvailable).toBe(11);
  void h.session.connect(PORT);
  await h.run(4500);
  const snap = h.session.snapshot;
  expect(snap.overlays).toContain('ORPHANED_MOTION');
  expect(snap.base).toBe('IDENTIFYING');
  expect(snap.classification).toBeNull();
  expect(snap.job).toBeNull();
  const writes = () => h.transports.at(-1)!.writes.map(shown);
  expect(writes()).toEqual(['{sr:null}\\n']);
  const before = writes().length;
  expect(h.session.stopJob().allowed).toBe(true);
  expect(h.session.stopJob().allowed).toBe(true);
  expect(h.session.request({ intent: 'resume' }).allowed).toBe(false);
  await h.run(200);
  expect(writes().slice(before)).toEqual(['!', '!']);
  expect(h.device.snapshot().plannerAvailable).toBe(11);
  const events = h.transports.at(-1)!.events;
  const firstQuery = events.length;
  for (const key of ['sr', 'stat', 'hold', 'qr', 'fb']) {
    send(JSON.stringify({ [key]: null }) + '\n');
    await h.run(200);
  }
  expect(h.session.snapshot.classification).toBeNull();
  expect(h.device.snapshot().plannerAvailable).toBe(11);
  const replies = () => events.slice(firstQuery).filter(e => e.dir === 'r').map(e => shown(e.bytes)).join('');
  expect(replies()).not.toContain('"r":');
  // Raw bench intervention, never a Run session command.
  send('%');
  await h.run(500);
  send('{"qr":null}\n');
  await h.run(200);
  expect(replies()).toContain('"qr":32');
  expect(h.device.snapshot()).toMatchObject({ stat: 3, hold: 0, plannerAvailable: 32, position: held.position });
});

it('does not silently retire orphaned motion when the previous queue runs out', async () => {
  const fb = 450.07;
  const h = harness('en', {
    device: { start: 'ready', build: { ...BUILD_450_02, fb } },
    session: { release: JOBS_RELEASE_NO_FI, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
  });
  h.endpoint.hostWrite(new TextEncoder().encode('N36 G1 X10 F60\n'));
  await h.run(250);
  void h.session.connect(PORT);
  await h.run(4500);
  expect(h.session.snapshot.overlays).toContain('ORPHANED_MOTION');
  expect(h.device.snapshot().stat).toBe(5);
  await h.run(8000);
  expect(h.device.snapshot()).toMatchObject({ stat: 3, hold: 0, plannerAvailable: 32 });
  expect(h.session.snapshot.overlays).toContain('ORPHANED_MOTION');
  expect(h.session.snapshot.job).toBeNull();
  const closed = h.session.disconnect();
  await h.run(200);
  expect(await closed).toEqual({ allowed: true });
  void h.session.connect(PORT, { unknown: true });
  await h.run(4500);
  expect(h.session.snapshot.overlays).not.toContain('ORPHANED_MOTION');
  expect(h.session.snapshot.overlays).toContain('UNKNOWN');
  expect(h.session.snapshot.job).toBeNull();
  expect(h.session.request({ intent: 'resume' }).allowed).toBe(false);
});

it('a responsive classified board ends the orphan hold on Stop alone, with no restart', async () => {
  const fb = 450.07;
  const h = harness('en', {
    device: { start: 'ready', build: { ...BUILD_450_02, fb } },
    session: { release: JOBS_RELEASE_NO_FI, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
  });
  h.endpoint.hostWrite(new TextEncoder().encode('G1 X10 F30\nG1 X20 F30\n'));
  await h.run(500);
  h.endpoint.hostWrite(new TextEncoder().encode('!'));
  await h.run(1000);
  void h.session.connect(PORT);
  await h.run(4500);
  expect(h.session.snapshot.classification?.mode).toBe('full');
  expect(h.session.snapshot.overlays).toContain('ORPHANED_MOTION');
  expect(h.device.snapshot().hold).toBe(6);
  expect(h.device.snapshot().plannerAvailable).toBeLessThan(32);
  const lines = () => h.transports.at(-1)!.writes.map(shown);
  expect(lines()).not.toContain('%');
  const before = lines().length;
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(3500);
  const sent = lines().slice(before);
  expect(sent.filter(v => ['!', '%', '~', '\\x04'].includes(v))).toEqual(['!', '%']);
  expect(sent.join(' ')).toMatch(/!.*hold.*hold.*%.*M5.*M9/);
  expect(h.device.snapshot()).toMatchObject({ hold: 0, plannerAvailable: 32 });
  expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
  expect(h.session.request({ intent: 'resume' }).allowed).toBe(false);
});
