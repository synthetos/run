import type { SnapshotMessage } from '../machine-worker/rpc.ts';

const OPEN = new Set(['awaitingRead', 'restoreRequired', 'switchCheck']);

/**
 * The session in which this page saw the update finish, or `current`: the board's check after the update went from
 * open to clear and verified, or the flasher's own version check closed in this session. Done belongs to that session
 * only, so Disconnect and Connect show the board as it is (the release card), never Done again.
 */
export function finishedEpoch(prior: SnapshotMessage | null, next: SnapshotMessage, current: number | null): number | null {
  const post = next.postFlash;
  const s = next.snapshot;
  if (post?.phase !== 'clear' || post.verified !== true || post.boardId !== s.identity?.id) return current;
  const before = prior?.postFlash;
  if (before && before.boardId === post.boardId && OPEN.has(before.phase)) return s.epoch;
  const flash = next.flash;
  return flash?.phase === 'done' && flash.versionCheck?.ok === true && flash.checkedEpoch === s.epoch ? s.epoch : current;
}
