/**
 * After a reload, whether the board itself can end the position check (SAFETY §4.6 "On load").
 *
 * Every configured axis read as not homed: there is no old position to trust, so the check ends as on a first
 * connect. Any axis read as homed: the check stays, and the page asks only when this is the board of an unfinished
 * session. A cut-off job or search, or any other reason for UNKNOWN, always keeps its own check.
 */
import { rotaryConfigured } from '../homedAxes.ts';
import type { SessionState } from '../types.ts';
import type { Tx } from './transaction.ts';

/** Decided once, at the end of the first READING pass. */
export function resolveReload(t: Tx, resting: boolean, capable: boolean): void {
  const { previousBoards: prior, reloadFlags } = t.s;
  if (!prior) return;
  t.set({ previousBoards: undefined, reloadFlags: undefined });
  const board = resting && capable ? onlyReload(t.s, prior) : null;
  if (board === null) return;
  const flags = homingFlags(t.s, reloadFlags);
  // An absent flag cannot stand in for a confirmed zero.
  if (!flags.every(v => v === 0 || v === 1)) return;
  if (flags.every(v => v === 0)) t.removeOverlay('UNKNOWN');
  else t.set({ notices: { ...t.s.notices, reloadBoard: prior.includes(board) ? 'same' : 'different' } });
}

/** This board's id, when both boards are known by id and nothing but the reload puts the position in doubt; else null. */
function onlyReload(s: SessionState, prior: readonly string[]): string | null {
  const id = s.identity?.id;
  if (!id?.trim() || prior.length === 0 || !prior.every(p => !!p.trim())) return null;
  const alone = s.notices.previousLiveSession === true && !s.live.interruptedHome && !s.live.interruptedJob &&
    s.overlays.length === 1 && s.overlays[0] === 'UNKNOWN';
  return alone ? id : null;
}

function homingFlags(s: SessionState, read: SessionState['reloadFlags']): readonly unknown[] {
  const raw = read?.hom;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [undefined];
  const hom = raw as Record<string, unknown>;
  const flags = [read?.home, hom['x'], hom['y'], hom['z']];
  if (rotaryConfigured(s) || 'a' in hom) flags.push(hom['a']);
  return flags;
}
