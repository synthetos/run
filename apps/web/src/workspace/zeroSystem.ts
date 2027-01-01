/**
 * In the Zero step a zero is for the file that is open. While the board is in another coordinate system than the one
 * that file cuts in, a zero would go where the file never looks (SY-4), so the system comes first, as in the travel
 * question at Start. In the other steps the zero buttons stay as they are.
 */
import type { MotionAxis } from '../machine-worker/rpc.ts';
import { activeCode, systemToSelect } from './cutZero.ts';
import { currentFile } from './fileBridge.ts';
import type { JobUi } from './jobUi.ts';
import { jobStep } from './jobWorkflow.ts';
import { atToolChange, zeroBlocked } from './toolChangeControls.ts';

export const selectFirstLabel = (system: string): string => `Select ${system} first`;

export const selectFirstWhy = (s: JobUi['snapshot'], system: string): string => `The file cuts in ${system}. The board is in ${(s && activeCode(s)) ?? 'another system'}.`;

/** The system to select before a zero is set in the Zero step, or null. */
export function systemBeforeZero(s: JobUi['snapshot']): string | null {
  return jobStep.value !== 'zero' || atToolChange(s) ? null : systemToSelect(s, currentFile.value?.preview?.cutSystems);
}

/** Why Set zero on `axes` is not offered now, or null. */
export function zeroWaits(s: JobUi['snapshot'], axes: readonly MotionAxis[]): string | null {
  const system = systemBeforeZero(s);
  return system === null ? zeroBlocked(s, axes) : selectFirstLabel(system);
}
