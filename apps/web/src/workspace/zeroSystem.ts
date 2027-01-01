/**
 * In the Zero step a zero is for the file that is open. While the board is in another coordinate system than the one
 * that file cuts in, a zero would go where the file never looks (SY-4), so the system comes first, as in the travel
 * question at Start. In the other steps the zero buttons stay as they are.
 *
 * After a restart the session names the systems with a zero to set again (zeroAgain.ts). Then these come first, also
 * for a file with two systems.
 */
import { c41SelectFirst } from '@synthetos/safety';
import type { MotionAxis } from '../machine-worker/rpc.ts';
import { blockedZero, type BlockedZero } from './blockedZero.ts';
import { activeCode, cutZero, notZeroedHere, systemToSelect } from './cutZero.ts';
import { currentFile } from './fileBridge.ts';
import type { JobUi } from './jobUi.ts';
import { jobStep } from './jobWorkflow.ts';
import { atToolChange, zeroBlocked } from './toolChangeControls.ts';
import { zeroAgain, type ZeroBlock } from './zeroAgain.ts';

export const selectFirstLabel = (system: string): string => c41SelectFirst({ system });

const cutIn = (s: JobUi['snapshot']): string | null => systemToSelect(s, currentFile.value?.preview?.cutSystems);

const openZeros = (s: JobUi['snapshot']): ZeroBlock | null =>
  zeroAgain({ snapshot: s, job: s?.job ?? null, active: false }, currentFile.value?.preview);

export const selectFirstWhy = (s: JobUi['snapshot'], system: string): string =>
  (cutIn(s) === system ? null : openZeros(s)?.text) ?? `The file cuts in ${system}. The board is in ${(s && activeCode(s)) ?? 'another system'}.`;

/** The system to select before a zero is set in the Zero step, or null. */
export function systemBeforeZero(s: JobUi['snapshot']): string | null {
  if (jobStep.value !== 'zero' || atToolChange(s)) return null;
  const block = openZeros(s);
  return block === null ? cutIn(s) : systemOf(s, block);
}

/** Null while the board is in one of the systems to set again, and while its system is not read. */
function systemOf(s: JobUi['snapshot'], { systems }: ZeroBlock): string | null {
  const active = s && activeCode(s);
  const codes = systems.map((system) => `G${String(53 + system)}`);
  return active === null || codes.includes(active) ? null : codes[0] ?? null;
}

/** The systems of the open file by name when it cuts in more than one, else none. */
export function severalSystems(s: JobUi['snapshot']): readonly string[] {
  const { systems } = cutZero(s, currentFile.value?.preview?.cutSystems);
  return systems.length > 1 ? systems : [];
}

/**
 * A file with more than one system: the next one to zero, once the board's own is zeroed here. Only an offer: a zero
 * set there earlier stays as good, so no button goes off for it. Not for a file that leaves its first system to the
 * board: with the other one selected, that part would be cut there too. When all are zeroed and a cut is still past
 * travel, its system is offered again (RW-1).
 */
export function systemOffered(s: JobUi['snapshot']): string | null {
  const cuts = currentFile.value?.preview?.cutSystems;
  if (jobStep.value !== 'zero' || s === null || atToolChange(s) || openZeros(s) !== null) return null;
  if (cuts === undefined || cuts.systems.length < 2 || cuts.systems.includes('board')) return null;
  const active = activeCode(s);
  const open = notZeroedHere(s, cuts);
  const stop = stopsIn(s);
  // The cut past travel is in the board's own: that zero is set again first (ZW-2).
  return active === null || active === stop || open.includes(active) ? null : open[0] ?? stop;
}

/** The system of the cut past travel, or null. */
const stopsIn = (s: JobUi['snapshot']): string | null => zeroStops(s)?.system ?? null;

/**
 * The system to write into the first part of the file, which names none, or null. No button can set the other zeros:
 * with their system selected, the first part would be cut there too. Said once the zero of the board's own is set (RW-2).
 */
export function systemToWrite(s: JobUi['snapshot']): string | null {
  const cuts = currentFile.value?.preview?.cutSystems;
  const active = s === null ? null : activeCode(s);
  if (active === null || cuts?.systems.includes('board') !== true || atToolChange(s)) return null;
  const open = notZeroedHere(s, cuts);
  return open.length === 0 || open.includes(active) || stopsInFirst(s) ? null : active;
}

/** The cut past travel is in the part that names no system: its own zero comes first. */
function stopsInFirst(s: JobUi['snapshot']): boolean {
  const stop = zeroStops(s);
  return stop !== null && stop.system === null;
}

/** A cut of the open file is past travel from the zero it has now (blockedZero.ts). */
export const zeroStops = (s: JobUi['snapshot']): BlockedZero | null => blockedZero(s?.job, currentFile.value?.preview);

/** In the Zero step a zero, or the system for it, is the next press. */
export const zeroComesNext = (s: JobUi['snapshot'], block: ZeroBlock | null): boolean =>
  block !== null || systemBeforeZero(s) !== null || systemOffered(s) !== null || zeroStops(s) !== null || systemToWrite(s) !== null;

/** Why Set zero on `axes` is not offered now, or null. */
export function zeroWaits(s: JobUi['snapshot'], axes: readonly MotionAxis[]): string | null {
  const system = systemBeforeZero(s);
  return system === null ? zeroBlocked(s, axes) : selectFirstLabel(system);
}
