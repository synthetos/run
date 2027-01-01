/**
 * After a reload, a marker of another board that this board was settled against counts as absent for this board only
 * (SAFETY §4.6). `settledBoards` holds pairs: the board a marker names, and a board settled since.
 */
import { expect, it } from 'vitest';
import type { InterruptedRecords } from '../src/session/liveState.ts';
import { EN_APPROVED, JOBS_RELEASE } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const A = 'SIM-EN-0001';
const B = 'SIM-EN-0002';
const C = 'SIM-EN-0003';
const XYZ = ['x', 'y', 'z'] as const;
const SWITCHES = { __layout: 10002, xam: 1, yam: 1, zam: 1, aam: 0, xsn: 1, xsv: 1500, xtm: 150, ysn: 1, ysv: 1500, ytm: 150, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 40 };

async function connected(id: string, records: InterruptedRecords, unknown: boolean | 'update' = true): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 0, id, eeprom: SWITCHES }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  h.device.setHomed([...XYZ]);
  void h.session.connect(PORT, { unknown, ...records });
  await h.run(3000);
  expect(h.session.snapshot.identity?.id).toBe(id);
  return h;
}

const state = ({ session: { snapshot: s } }: Harness) => ({ unknown: s.overlays.includes('UNKNOWN'), board: s.notices.reloadBoard });
const FREE = { unknown: false, board: undefined };
const SAME = { unknown: true, board: 'same' };
const DIFFERENT = { unknown: true, board: 'different' };
const FOR_B = [[A, B]] as const;

it.each<[string, string, InterruptedRecords, object]>([
  ['B, settled against A: no check', B, { previousBoards: [A], settledBoards: FOR_B }, FREE],
  ['C, never settled: A counts', C, { previousBoards: [A], settledBoards: FOR_B }, DIFFERENT],
  ['A itself: its own marker counts', A, { previousBoards: [A], settledBoards: FOR_B }, SAME],
  ['A itself, though a pair names it twice', A, { previousBoards: [A], settledBoards: [[A, A]] }, SAME],
  ['B with a crash of its own after it was settled', B, { previousBoards: [A, B], settledBoards: FOR_B }, SAME],
  ['B, settled against A but not against C', B, { previousBoards: [A, C], settledBoards: FOR_B }, DIFFERENT],
  ['B, settled against both', B, { previousBoards: [A, C], settledBoards: [[A, B], [C, B]] }, FREE],
  ['no pairs at all', B, { previousBoards: [A] }, DIFFERENT],
])('%s', async (_name, id, records, expected) => {
  expect(state(await connected(id, records))).toEqual(expected);
});

it('B then follows the rules of an ordinary connection: same base, overlays and homing evidence, nothing settled', async () => {
  const now = (await connected(B, { previousBoards: [A], settledBoards: FOR_B })).session.snapshot;
  const plain = (await connected(B, {}, false)).session.snapshot;
  const seen = ({ base, overlays, notices, missingSwitchAxes }: typeof now) => ({ base, overlays, notices, missingSwitchAxes });
  expect(seen(now)).toEqual(seen(plain));
  expect(now.notices.positionSettled).toBeUndefined();
});

it.each<[string, InterruptedRecords, true | 'update']>([
  ['a job that was cut off', { interruptedJobs: new Map([[B, null]]) }, true],
  ['a homing search that was cut off', { interruptedHomes: new Map([[B, ['x'] as const]]) }, true],
  ['the boards are not known: an unnamed marker, a discarded page or a session left here', { previousBoards: undefined }, true],
  ['an update', { previousBoards: undefined }, 'update'],
])('keeps its own check: %s', async (_name, cut, unknown) => {
  const h = await connected(B, { previousBoards: [A], settledBoards: FOR_B, ...cut }, unknown);
  expect(state(h)).toEqual({ unknown: true, board: undefined });
});

it('a loss this session saw itself keeps its check', async () => {
  const h = await connected(B, { previousBoards: [A], settledBoards: FOR_B });
  h.endpoint.disconnect();
  await h.run(1000);
  h.session.acknowledgeLost();
  h.endpoint.reconnect();
  await h.run(100);
  void h.session.connect(PORT, { unknown: true, previousBoards: [A], settledBoards: FOR_B });
  await h.run(3000);
  expect(state(h)).toEqual({ unknown: true, board: undefined });
});
