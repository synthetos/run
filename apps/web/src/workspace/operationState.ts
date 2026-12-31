import type { ProbeSnapshot } from '../machine-worker/probeShared.ts';

function isProbeSnapshot(v: unknown): v is ProbeSnapshot {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o['step'] === 'string' && typeof o['touch'] === 'object' && o['touch'] !== null && typeof o['plateOut'] === 'boolean';
}

/** The probe view on the snapshot (`probeZ`), or null until the session publishes one. */
export function probeSnapshotOf(snapshot: unknown): ProbeSnapshot | null {
  if (typeof snapshot !== 'object' || snapshot === null) return null;
  const o = snapshot as Record<string, unknown>;
  const probeZ = o['probeZ'];
  return isProbeSnapshot(probeZ) ? probeZ : null;
}

export function probeBusy(snapshot: unknown): string | null {
  const probe = probeSnapshotOf(snapshot);
  return probe && probe.step !== 'closed' && probe.step !== 'result' ? 'Probe Z is in progress.' : null;
}

/** Keep the general controls unavailable until plate removal. The result card has its own Lift Z. */
export function probeControlReason(probe: Pick<ProbeSnapshot, 'step' | 'plateOut'> | null, control: 'jog' | 'spindle'): string | null {
  if (probe === null) return null;
  if (probe.step !== 'closed' && probe.step !== 'result') {
    return control === 'jog' ? 'Jog is off during the touch test and the probe: a hand may be at the tool.' : 'Probe Z is in progress.';
  }
  return probe.plateOut ? 'Take the touch plate and lead off first, then confirm it under Position.' : null;
}

/** The line under Jog or Spindle. While the plate is out, Position says so with its button, so it is not repeated. */
export function probeControlNote(probe: Pick<ProbeSnapshot, 'step' | 'plateOut'> | null, control: 'jog' | 'spindle'): string | null {
  const settled = probe === null || probe.step === 'closed' || probe.step === 'result';
  return settled && probe?.plateOut === true ? null : probeControlReason(probe, control);
}
