import { expect } from 'vitest';
import { runUntil, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';

export async function typedLimit() {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb } },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { sl: 1, xtm: 150, xtn: 0, xvm: 300, xfr: 300, xjm: 20 },
  });
  const { session } = h;
  expect(session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }).allowed).toBe(true);
  await h.run(1000);
  // Start at the original split's 39th boundary (120 = 160 × 39/52).
  // The real position read and final 13 pieces stay on the same grid, including
  // the first refused X150.7692. Skip 24 simulated seconds of unrelated travel.
  h.model.setMachinePosition({ x: 120 });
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
  expect(await runUntil(h, () => session.state.overlays.includes('FAULT'), 12000, 100)).toBe(true);
  await h.run(1000);
  const pieces = writes(h).slice(start).filter(w => w.startsWith('G0 X')).map(w => Number(w.slice(4)));
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces.at(-2)).toBeLessThanOrEqual(150);
  expect(pieces.at(-2)).toBe(147.6923);
  expect(pieces.at(-1)).toBe(150.7692);
  return h;
}
