import type { SessionState } from './types.ts';

/** A reset or a verified exit from alarm retires the switch diagnosis. */
export function retireLimit(t: { s: SessionState; set(patch: Partial<SessionState>): void }): void {
  if (!t.s.notices.limitHit) return;
  const { limitHit: _cleared, ...notices } = t.s.notices;
  t.set({ notices });
}
