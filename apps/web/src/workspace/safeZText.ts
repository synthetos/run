/** The words for the lift after Stop job, as approved with SAFETY §4.4a Safe Z. */
import type { LiftOutcome } from '../machine-worker/liftMessage.ts';

export const SAFE_Z_TEXT = Object.freeze({
  setting: 'Safe Z after Stop job',
  automatic: 'Automatic',
  custom: 'Custom',
  off: 'Off',
  height: 'Safe Z (machine mm)',
  explanation: 'After Stop job in a job Run started, Run turns off the spindle and coolant, then raises Z if it can. This includes stops from another tab or a paired phone. Choose Off if the tool can’t lift straight out.',
  automaticDetail: '1 mm below the top of Z travel after homing Z on this connection.',
  outside: 'Safe Z is outside Z travel.',
  offline: 'Connect to check Safe Z.',
  needsSwitch: 'Needs a Z homing switch at the top.',
  lifting: 'Lifting to Safe Z…',
  atHeight: 'Z is at or above Safe Z.',
  unavailable: 'Safe Z lift unavailable.',
  remedy: 'Check clearance before restarting.',
});

interface AfterStop {
  readonly lift?: { readonly outcome?: LiftOutcome };
  readonly notices: { readonly motion?: { readonly kind: string } | null };
}

/** How the lift after Stop job ended, as long as that stop is the last thing that moved; null: nothing to say. */
export function liftResult({ lift, notices }: AfterStop): string | null {
  if (notices.motion?.kind !== 'stopped') return null;
  if (lift?.outcome === 'atHeight') return SAFE_Z_TEXT.atHeight;
  return lift?.outcome === 'unavailable' ? SAFE_Z_TEXT.unavailable : null;
}

/** The same with what to do about it, for the job card: the strip has no room for that. */
export function liftResultInFull(s: AfterStop): string | null {
  const result = liftResult(s);
  return result === SAFE_Z_TEXT.unavailable ? `${result} ${SAFE_Z_TEXT.remedy}` : result;
}
