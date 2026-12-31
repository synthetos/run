import { rotaryConfigured } from '../homedAxes.ts';
import type { Tx } from './transaction.ts';

// Consume this evidence once, at the end of the initial READING pass.
// An absent flag cannot stand in for a confirmed zero.
export function resolveReload(t: Tx, resting: boolean): void {
  const s = t.s;
  const prior = s.previousBoards;
  if (!prior) return;
  t.set({ previousBoards: undefined, reloadFlags: undefined });
  const id = s.identity?.id;
  if (!resting || !id?.trim() || !prior.length || prior.some(v => !v.trim()) ||
      !s.notices.previousLiveSession || s.live.interruptedHome ||
      s.overlays.length !== 1 || s.overlays[0] !== 'UNKNOWN') return;
  const { home, hom: raw } = s.reloadFlags ?? {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const hom = raw as Record<string, unknown>;
  const flags = [home, hom['x'], hom['y'], hom['z']];
  if (rotaryConfigured(s) || 'a' in hom) flags.push(hom['a']);
  if (flags.some(v => v !== 0 && v !== 1)) return;
  if (flags.every(v => v === 0)) t.removeOverlay('UNKNOWN');
  else t.set({ notices: { ...s.notices, reloadBoard: prior.includes(id) ? 'same' : 'different' } });
}
