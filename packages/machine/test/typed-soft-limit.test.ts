import { expect, it } from 'vitest';
import { runUntil, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';

it('450.07 refuses a piece of G0 X160 after G28.3 and retains the typed reason through acknowledgement', async () => {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb } },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { sl: 1, xtm: 150, xtn: 0, xvm: 300, xfr: 300, xjm: 20 },
  });
  const { session } = h;
  expect(session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }).allowed).toBe(true);
  await h.run(1000);
  const move = { intent: 'typedMove', line: 'G0 X160' } as const;
  expect(session.request(move).allowed).toBe(true);
  await h.run(500);
  const travel = session.snapshot.notices.typed?.travel?.text;
  expect(travel).toBeTruthy();
  expect(session.request({ ...move, travel: travel! }).allowed).toBe(true);
  await h.run(500);
  expect(session.snapshot.notices.typed?.kind).toBe('lowZ');
  const start = writes(h).length;
  expect(session.request({ ...move, travel: travel!, lowZ: 'asTyped' }).allowed).toBe(true);
  expect(await runUntil(h, () => session.snapshot.overlays.includes('FAULT'), 45000, 100)).toBe(true);
  await h.run(1000);
  const pieces = writes(h).slice(start).filter(w => w.startsWith('G0 X')).map(w => Number(w.slice(4)));
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces.at(-2)).toBeLessThanOrEqual(150);
  expect(pieces.at(-1)).toBe(150.7692);
  const reason = 'The board refused part of this move because it exceeded a soft limit.';
  expect(session.snapshot.fault).toMatchObject({ cause: 'exceptionReport', detail: reason });
  expect(session.snapshot.notices.typed).toMatchObject({ kind: 'refused', line: move.line, text: reason });
  expect(session.snapshot.notices.motion?.text).not.toContain('status 220');
  expect(session.ackFault().allowed).toBe(true);
  await h.run(3000);
  expect(session.snapshot.base).toBe('CONNECTED_UNKNOWN');
  expect(session.snapshot.notices.limitHit).toBe(reason);
  expect(session.request({ intent: 'positionVerify' }).allowed).toBe(true);
  expect(session.snapshot.base).toBe('ALARM');
  expect(session.snapshot.notices.limitHit).toBe(reason);
  expect(session.request({ intent: 'clearAlarm' }).allowed).toBe(true);
  await h.run(800);
  expect(session.snapshot.notices.limitHit).toBeUndefined();
  expect(session.snapshot.notices.motion?.text).not.toContain('status 220');
});
