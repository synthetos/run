/**
 * After the M30 of a job in G55 or with a G92 the board still prints that job's `ofs` until its next G-code line (bench
 * 201, 450.08, 2026-12-31). It is no G92 (WZ-6): nothing may say "G92 on", and the old total is not shown. A G92 that
 * is in force is still shown: at rest, inside a running file, and after a Stop job that could not take it off.
 */
import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { loseOne } from './droppedPressHarness.ts';
import { confirmFor, EN_APPROVED, JOBS_RELEASE, load, runUntil } from './jobHarness.ts';
import { harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const IN_G55 = 'G21 G90 G55\nG1 X5 Y7 F700\nM30';
const WITH_G92 = 'G21 G90 G54\nG92 X2\nG1 X5 Y7 F700\nM30';

async function board() {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const line of ['G10 L2 P1 X3 Y11', 'G10 L2 P2 X-5 Y-6', 'G21 G90 G54']) {
    for (const b of new TextEncoder().encode(`${line}\n`)) h.device.receive(b, false);
    await h.run(300);
  }
  void h.session.connect(PORT);
  await h.run(4000);
  const view = () => droView(h.session.snapshot, h.clock.now());
  return {
    h,
    g92On: () => view().marker?.g92,
    total: () => view().wcs.total,
    ask: async (request: Parameters<typeof h.session.request>[0]) => { expect(h.session.request(request)).toEqual({ allowed: true }); await h.run(4000); },
    start: async (text: string) => { await load(h, text); expect(h.session.startJob([], confirmFor(h)).allowed).toBe(true); },
    done: async () => { expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 60_000)).toBe(true); await h.run(4000); },
  };
}
type Board = Awaited<ReturnType<typeof board>>;

/** The job has started and the board is on its G1, at F700. A faster report is of its G0, with the line of the job before. */
function cutting({ h }: Board, text: string): boolean {
  const { job, live } = h.session.snapshot;
  const line = text.split('\n').findIndex((l) => l.startsWith('G1')) + 1;
  return job !== null && job.startedAt !== null && job.endedAt === null && live.line === line && live.vel !== 0 && (live.vel ?? 0) <= 700;
}

/** Every state of the hint while the G1 of the job runs. */
async function whileCutting(b: Board, text: string): Promise<Set<boolean | undefined>> {
  await b.start(text);
  const seen = new Set<boolean | undefined>();
  await runUntil(b.h, () => {
    if (cutting(b, text) && b.h.session.snapshot.live.pairedAxes?.includes('x')) seen.add(b.g92On());
    return b.h.session.snapshot.job?.phase === 'done';
  }, 60_000, 20);
  await b.h.run(4000);
  return seen;
}

it.each([['in G55', IN_G55], ['with a G92', WITH_G92]])('after the M30 of a job %s no G92 is shown, nor the old total', async (_, text) => {
  const b = await board();
  expect(b.total()).toMatchObject({ x: 3, y: 11 });
  await b.start(text);
  await b.done();
  expect(b.h.session.snapshot.values['g92']?.value).toMatchObject({ x: 0, y: 0, z: 0 });
  expect(b.g92On()).toBe(false);
  expect(b.total()).toBeNull();
  await b.ask({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 });
  expect(b.g92On()).toBe(false);
  // A G92 set now is shown, and its read-back makes the total right again.
  await b.ask({ intent: 'tempOffset', axes: ['x'] });
  expect(b.g92On()).toBe(true);
  expect(b.total()?.x).not.toBe(3);
  await b.ask({ intent: 'tempOffset', clear: true });
  expect(b.g92On()).toBe(false);
  expect(b.total()).toMatchObject({ x: 3, y: 11 });
});

it.each([['in G55', IN_G55], ['with a G92', WITH_G92]])('the next job after one %s: no G92 is shown until its own', async (_, text) => {
  const b = await board();
  await b.start(text);
  await b.done();
  expect(await whileCutting(b, 'G21 G90 G54\nG1 X20 Y9 F700\nM30')).toEqual(new Set([false]));
  // Twice from one place: the second time its G92 is the one the board still prints in `ofs`.
  const own = 'G21 G90 G54\nG0 X0 Y0\nG92 X2\nG1 X20 Y9 F700\nM30';
  expect(await whileCutting(b, own)).toEqual(new Set([true]));
  expect(await whileCutting(b, own)).toEqual(new Set([true]));
});

it.each([['taken off, and not shown', false], ['still in force when its G92.1 got no answer, and shown', true]])('after Stop job in the middle of a file its G92 is %s', async (_, lost) => {
  const b = await board();
  if (lost) loseOne(b.h, (line) => line === 'G92.1');
  await b.start(IN_G55);
  await b.done();
  // Long enough that the M30 is not sent yet: one that the board has in its queue clears the G92.
  const more = Array.from({ length: 60 }, (_v, i) => `G1 X${String(i % 2 === 0 ? 10 : 20)}`).join('\n');
  const text = WITH_G92.replace('M30', `${more}\nM30`);
  await b.start(text);
  expect(await runUntil(b.h, () => cutting(b, text), 20_000, 20)).toBe(true);
  await b.h.run(500);
  expect(b.g92On()).toBe(true);
  await b.ask({ intent: 'stopJob' });
  await b.h.run(4000);
  expect(b.h.session.snapshot.job?.phase).toBe('stopped');
  expect(b.h.session.snapshot.values['g92']?.value).toMatchObject({ x: lost ? -5 : 0 });
  expect(b.g92On()).toBe(lost);
  if (!lost) expect(b.total()).toMatchObject({ x: 3, y: 11 });
});
