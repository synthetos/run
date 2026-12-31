/**
 * Done belongs to the session that finished the update (update/finished.ts). A later Disconnect and Connect shows
 * the board as it is, with the release card, even though the board's check stays clear and verified.
 */
import { expect, it } from 'vitest';
import type { SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { finishedEpoch } from '../src/update/finished.ts';

const ID = 'SIM-EN-0001';
const clear = { boardId: ID, phase: 'clear', verified: true };
const at = (epoch: number, postFlash: object | null, flash: object | null = null): SnapshotMessage =>
  ({ snapshot: { epoch, identity: { id: ID } }, postFlash, flash }) as unknown as SnapshotMessage;
const flasherDone = (checkedEpoch: number, ok = true) => ({ phase: 'done', versionCheck: { ok }, checkedEpoch });

it('the check going from open to clear and verified sets Done for that session', () => {
  for (const phase of ['awaitingRead', 'restoreRequired', 'switchCheck']) {
    expect(finishedEpoch(at(3, { boardId: ID, phase }), at(3, clear), null)).toBe(3);
  }
});

it('a later session with the same clear check keeps the old session, so Done is gone after Disconnect and Connect', () => {
  expect(finishedEpoch(at(3, clear), at(4, clear), 3)).toBe(3);
  expect(finishedEpoch(null, at(4, clear), 3)).toBe(3);
  expect(finishedEpoch(at(3, clear), at(4, clear), null)).toBeNull();
});

it('a check that is not clear, not verified, or for another board sets nothing', () => {
  const open = at(3, { boardId: ID, phase: 'awaitingRead' });
  expect(finishedEpoch(open, at(3, { ...clear, verified: false }), null)).toBeNull();
  expect(finishedEpoch(open, at(3, { ...clear, phase: 'restoreRequired' }), null)).toBeNull();
  expect(finishedEpoch(open, at(3, { ...clear, boardId: 'OTHER' }), null)).toBeNull();
  expect(finishedEpoch(at(3, { boardId: 'OTHER', phase: 'awaitingRead' }), at(3, clear), null)).toBeNull();
});

it('the flasher\'s own version check counts only when it closed in this session', () => {
  expect(finishedEpoch(null, at(5, clear, flasherDone(5)), null)).toBe(5);
  expect(finishedEpoch(null, at(5, clear, flasherDone(4)), null)).toBeNull();
  expect(finishedEpoch(null, at(5, clear, flasherDone(5, false)), null)).toBeNull();
  expect(finishedEpoch(null, at(5, clear, { ...flasherDone(5), phase: 'verifying' }), null)).toBeNull();
});
