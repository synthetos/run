/**
 * The A axis of the jog pad (owner, 2027-01-01): when its row is there, and why it is off. The row comes with the chosen
 * machine's A axis, so it does not come and go with the connection. The session decides every press again
 * (packages/machine motion/jogRotary.ts).
 *
 * Pure.
 */
import { jogBlocked } from './toolChangeControls.ts';
import { machineAxes } from './motion.ts';
import { rotaryBoard } from './rotaryProfile.ts';
import { selectedMachine } from './machineBeds.ts';
import type { LiveView } from './model.ts';

/** Steps of A, in degrees. */
export const STEPS_A: readonly number[] = Object.freeze([0.1, 1, 10, 90]);

export const A_SPEED = 'The jog speed counts as degrees per minute.';
const A_LENGTH = 'The board counts A as a length. Set A to Standard on the Board page.';
const A_OFF = 'A is off on the board. Set A to Standard on the Board page.';
const A_OTHER_BOARD = 'A is set up for a different board.';
const A_UNREAD = 'The board has not reported its A axis yet.';

export function hasRotaryRow(): boolean {
  return machineAxes({}).includes('a');
}

/** Why A cannot be jogged on this board, or null. Without a board the whole pad says why itself. */
export function rotaryOff(view: LiveView | null): string | null {
  const s = view?.message?.snapshot;
  if (view === null || s === undefined || s.identity === null) return null;
  const change = jogBlocked(s, { a: 1 });
  if (change !== null) return change;
  if (rotaryBoard(s, selectedMachine.value) === null) return A_OTHER_BOARD;
  // The mode the session decides a press by. The page's list of settings can be older.
  const mode = s.rotaryMode;
  if (mode === 3) return A_LENGTH;
  if (mode === 0 || mode === 2) return A_OFF;
  return s.rotaryAvailable === true ? null : A_UNREAD;
}
