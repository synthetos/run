import type { SessionSnapshot } from '@synthetos/machine';

/** Display only. The worker revokes its connection-scoped proof before
 * a start. Never infer "off" from a missing or contradictory field. */
export function confirmedOff(s: SessionSnapshot | null): boolean {
  if (!s || s.classification?.dialectId !== 'tinyg-en' || s.overlays.length) return false;
  const l = s.live;
  return l.outputsOff === true && l.spe === 0 && l.spc === 0 && l.sps === 0 && l.cof === 0 && l.com === 0;
}
