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

/** Why A is off: a few words in its row, the sentence behind them, the phone's sheet, and where it is put right. */
export interface RotaryOff {
  readonly words: string;
  readonly reason: string;
  readonly sheet: { readonly title: string; readonly text: string };
  readonly fix?: 'board' | 'library';
}

const SET_STANDARD = 'Set A to Standard on the Board page.';
const A_LENGTH: RotaryOff = { words: 'Set as a length', reason: `The board counts A as a length. ${SET_STANDARD}`, sheet: { title: 'A is set as a length', text: SET_STANDARD }, fix: 'board' };
const A_OFF: RotaryOff = { words: 'Off on the board', reason: `A is off on the board. ${SET_STANDARD}`, sheet: { title: 'A is off on the board', text: SET_STANDARD }, fix: 'board' };
const A_OTHER_BOARD: RotaryOff = { words: 'Different board', reason: 'A is set up for a different board.', sheet: { title: 'Different board', text: 'A is set up for a different board.' }, fix: 'library' };
const A_UNREAD: RotaryOff = { words: 'Not read yet', reason: 'The board has not reported its A axis yet.', sheet: { title: 'A is not read yet', text: 'The board has not reported its A axis yet.' } };
const toolChange = (reason: string): RotaryOff => ({ words: 'Off at a tool change', reason, sheet: { title: 'A is off at a tool change', text: 'Resume returns X, Y and Z to where the job stopped, not A.' } });

export function hasRotaryRow(): boolean {
  return machineAxes({}).includes('a');
}

/** Why A cannot be jogged on this board, or null. Without a board the whole pad says why itself. */
export function rotaryOff(view: LiveView | null): RotaryOff | null {
  const s = view?.message?.snapshot;
  if (view === null || s === undefined || s.identity === null) return null;
  const change = jogBlocked(s, { a: 1 });
  if (change !== null) return toolChange(change);
  if (rotaryBoard(s, selectedMachine.value) === null) return A_OTHER_BOARD;
  // The mode the session decides a press by. The page's list of settings can be older.
  const mode = s.rotaryMode;
  if (mode === 3) return A_LENGTH;
  if (mode === 0 || mode === 2) return A_OFF;
  return s.rotaryAvailable === true ? null : A_UNREAD;
}
