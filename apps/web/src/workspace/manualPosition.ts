import type { LiveView } from './model.ts';

export const POSITION_STALE = 'No status from the machine. Wait for it to answer.';

/** The DRO clock is rebased at receipt. A partial report can be newer than the last complete XYZ. */
export function positionReason(view: LiveView | null, now = view?.now ?? 0): string | null {
  const m = view?.message;
  if (!m || !view) return null;
  const { xyzAt, mpoAt } = m.snapshot.live;
  const age = m.dro.machineSource.ageMs;
  if (xyzAt === undefined || mpoAt === undefined || age === null) return POSITION_STALE;
  const elapsed = Math.max(0, now - view.receivedAt);
  return age + (mpoAt - xyzAt) + elapsed < m.lag.redMs ? null : POSITION_STALE;
}
