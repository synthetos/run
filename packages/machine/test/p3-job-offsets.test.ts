/**
 * The offsets read again once a job ends (jobOffsets.ts): a job's own G10, G92 or M30 changes the board's work
 * offsets without a read, so the values the zero check before the next Start uses (`ofs`, the page's boardZero),
 * the offsets panel and the DRO's total are read again, once, when the board is quiet.
 */
import { describe, expect, it } from 'vitest';
import { probeHarness, BUILD_450_02, EN_450_02_APPROVED } from './probeHarness.ts';
import { droView } from '../src/index.ts';
import { loseOne } from './droppedPressHarness.ts';
import { confirmFor, jobHarness, runUntil, start, writes } from './jobHarness.ts';

describe('the work offsets after a job', () => {
  it('done: a G10 L2 the job ran is in the ofs and g54 read after it, read once', async () => {
    const h = await jobHarness({ rxm: 0 });
    const before = await start(h, 'G21 G90\nG10 L2 P1 X7 Y8 Z-1\nG0 X1\nM30');
    expect(h.session.state.values['ofs']?.value).toMatchObject({ x: 0, y: 0, z: 0 });
    await runUntil(h, () => h.session.snapshot.job?.phase === 'done' && h.session.state.job?.offsetsReread === true && h.session.state.queue.length === 0 && !h.session.state.expected.some((e) => !e.late));
    const s = h.session.state;
    expect(s.values['ofs']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
    expect(s.values['g54']?.value).toMatchObject({ x: 7, y: 8, z: -1 });
    expect(s.values['ofs']?.at).toBeGreaterThanOrEqual(s.job?.endedAt as number);
    const after = writes(h).slice(before);
    const end = after.indexOf('N4 M30');
    expect(after.slice(end).filter((w) => w === '{"ofs":null}')).toHaveLength(1);
    expect(after.slice(end).filter((w) => /^\{"(unit|dist|coor|g92|g5[4-9])":null\}$/.test(w))).toEqual(['{"unit":null}', '{"coor":null}', '{"g92":null}', '{"dist":null}', '{"g54":null}', '{"g55":null}', '{"g56":null}', '{"g57":null}', '{"g58":null}', '{"g59":null}']);
    // Nothing more once read.
    const count = writes(h).length;
    await h.run(2000);
    expect(writes(h).slice(count).filter((w) => w.endsWith(':null}') && !w.startsWith('{"sr"'))).toEqual([]);
  });

  it('stopped: the G92 the board keeps after Stop job is read back, and the readout says so', async () => {
    const h = await jobHarness({ rxm: 0 });
    // The board keeps it only when the G92.1 after the stop did not reach it.
    loseOne(h, (line) => line === 'G92.1');
    const moves = Array.from({ length: 30 }, (_, i) => `G1 X${String(i % 2 === 0 ? 10 : 0)} F3000`);
    await start(h, ['G21 G90', 'G0 X5', 'G92 X0', ...moves, 'M30'].join('\n'));
    await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 8);
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await runUntil(h, () => h.session.snapshot.job?.phase === 'stopped' && h.session.state.job?.offsetsReread === true && h.session.state.queue.length === 0 && !h.session.state.expected.some((e) => !e.late));
    const s = h.session.snapshot;
    expect(s.values['g92']?.value).toMatchObject({ x: 5 });
    expect(s.values['ofs']?.value).toMatchObject({ x: 5 });
    expect(droView(s, s.live.lastRxAt as number).marker?.g92).toBe(true);
  });
});

it('450.07: M30 after an external G56 and G92 returns to G54 and clears both offset displays once', async () => {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb } },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
  });
  // The bench ran the same loaded file twice, changing offsets in between.
  await start(h, 'G21 G90\nG0 X5 Y5\nG1 X10 F800\nM30');
  await runUntil(h, () => h.session.snapshot.job?.phase === 'done');
  await h.run(1000);
  expect(h.session.state.job?.offsetsReread).toBe(true);
  h.model.setMachinePosition({ x: 10, y: 10 });
  expect(h.session.request({ intent: 'selectCoordSystem', system: 3 })).toEqual({ allowed: true });
  await h.run(500);
  expect(h.session.request({ intent: 'tempOffset', axes: ['x', 'y'] })).toEqual({ allowed: true });
  await h.run(500);
  expect(h.session.snapshot.values['g92']?.value).toMatchObject({ x: 10, y: 10 });
  expect(h.session.snapshot.live.coor).toBe(3);
  const before = writes(h).length;
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  await runUntil(h, () => h.session.snapshot.job?.phase === 'done');
  await h.run(2000);
  const s = h.session.snapshot;
  const lines = writes(h).slice(before);
  expect(lines).toContain('N4 M30');
  const after = lines.slice(lines.indexOf('N4 M30') + 1);
  expect(after.filter(w => w === '{"coor":null}')).toHaveLength(1);
  expect(after.filter(w => w === '{"g92":null}')).toHaveLength(1);
  expect(s.values['g92']?.value).toMatchObject({ x: 0, y: 0 });
  expect(s.live.coor).toBe(1);
  expect(droView(s, s.live.lastRxAt as number).marker?.g92).toBe(false);
});
