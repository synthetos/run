/**
 * After a reload, whether the board itself can end the position check (SAFETY §4.6 "On load").
 *
 * Every configured axis read as not homed: there is no old position to trust, so the check ends as on a first
 * connect. Any axis read as homed: the check stays, and the page asks only when this is the board of an unfinished
 * session. Markers of other boards that this board was settled against do not count for it: with no other marker left,
 * the check ends as on a first connect, homed or not. A cut-off job or search, or any other reason for UNKNOWN,
 * always keeps its own check.
 */
import { rotaryConfigured } from '../homedAxes.ts';
import { settleCount } from '../positionCount.ts';
import type { SessionState } from '../types.ts';
import type { Tx } from './transaction.ts';

/** Decided once, at the end of the first READING pass. */
export function resolveReload(t: Tx, resting: boolean, capable: boolean): void {
  const { previousBoards: prior, settledBoards: settled = [], homingFlags: read } = t.s;
  if (!prior) return;
  t.set({ previousBoards: undefined, settledBoards: undefined });
  const board = resting && capable ? onlyReload(t.s, prior) : null;
  if (board === null) return;
  const flags = homingFlags(t.s, read);
  // An absent flag cannot stand in for a confirmed zero.
  if (!flags.every(v => v === 0 || v === 1)) return;
  // This board's own marker always counts. Another board's is absent once this one was settled while it was there.
  const counts = prior.some(p => p === board || !settled.some(([marked, by]) => marked === p && by === board));
  if (!counts || flags.every(v => v === 0)) {
    t.removeOverlay('UNKNOWN');
    settleCount(t);
  } else t.set({ notices: { ...t.s.notices, reloadBoard: prior.includes(board) ? 'same' : 'different' } });
}

/** This board's id, when both boards are known by id and nothing but the reload puts the position in doubt; else null. */
function onlyReload(s: SessionState, prior: readonly string[]): string | null {
  const id = s.identity?.id;
  if (!id?.trim() || prior.length === 0 || !prior.every(p => !!p.trim())) return null;
  const alone = s.positionCount.check !== 'refused' && s.notices.previousLiveSession === true &&!s.live.interruptedHome && !s.live.interruptedJob &&
    s.overlays.length === 1 && s.overlays[0] === 'UNKNOWN';
  return alone ? id : null;
}

function homingFlags(s: SessionState, read: SessionState['homingFlags']): readonly unknown[] {
  const raw = read?.hom;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [undefined];
  const hom = raw as Record<string, unknown>;
  const flags = [read?.home, hom['x'], hom['y'], hom['z']];
  if (rotaryConfigured(s) || 'a' in hom) flags.push(hom['a']);
  return flags;
}
