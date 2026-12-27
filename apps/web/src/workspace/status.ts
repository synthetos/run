/**
 * What the machine strip says, in plain words (WORKSPACE_TENETS 3 and 4),
 * from the session snapshot the worker posted. Unknown is never shown as
 * zero: a value the board has not reported reads as an em dash.
 *
 * Pure: the same view gives the same words.
 */
import type { MachineCoolant } from '@synthetos/library';
import type { LiveView } from './model.ts';
import { boardLabel } from './boardLabels.ts';
import { readouts, spindleReportedOn } from './spindleReadout.ts';
import { connectedStatus, type StripStatus } from './stripState.ts';

export { boardLabel } from './boardLabels.ts';
export {
  COOLANT_TITLE, NOT_REPORTED, READOUT_KEYS, SPINDLE_TITLE, UNKNOWN,
  coord, coolantText, displayReadouts, num, spindleReportedOn, spindleText, type Readout,
} from './spindleReadout.ts';
export type { StripStatus, StripTone } from './stripState.ts';

function disconnected(machineName: string | null, entry: LiveView['entry']['step']): StripStatus {
  const title = entry === 'checking' ? 'Checking before connect' : entry === 'opening' ? 'Choosing the port' : entry === 'c1' ? 'Confirm to connect' : 'Not connected';
  return { connected: false, title, name: machineName ?? 'No board connected', tone: 'off', pill: null, text: null, readouts: [], spindleOn: false };
}

/** `coolant`: what the chosen machine says is wired to the coolant output (names the readout), null when unset. */
export function stripStatus(view: LiveView, machineName: string | null, coolant?: MachineCoolant | null): StripStatus {
  const s = view.message?.snapshot ?? null;
  const name = `${machineName ?? 'No machine profile'} · ${boardLabel(view)}`;
  const entry = view.entry.step;
  // The firmware update (SAFETY §4.8 as amended 2026-11-03): the session has no link while the board is in its bootloader.
  const flash = view.message?.flash ?? null;
  if (flash !== null && flash.phase !== 'done' && flash.phase !== 'failed' && (s === null || s.base === 'NOT_CONNECTED')) {
    const recovering = flash.phase === 'recovery';
    return { connected: false, title: recovering ? 'Recovering the firmware' : 'Updating the firmware', name: machineName ?? 'Board in its bootloader', tone: 'warn', pill: { text: 'Bootloader', tone: 'warn' }, text: 'Do not unplug the board or close this tab until the update finishes.', readouts: [], spindleOn: false };
  }
  if (s === null || s.base === 'NOT_CONNECTED') return disconnected(machineName, entry);
  const base = { connected: true, name, readouts: readouts(view, coolant), spindleOn: spindleReportedOn(view) };
  return connectedStatus(view, s, base);
}
