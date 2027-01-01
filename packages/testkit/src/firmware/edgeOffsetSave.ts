/**
 * When the board saves the offsets a G10 L2 or L20 changed (450.07 to 450.09, firmware/tinyg/cm_coords.c:
 * `_host_awaits_reply`, `_persist_coord_offsets` and `cm_deferred_write_callback`). Model option `offsetSaveMs`.
 *
 * At rest the board listens 100 ms after the G10 and saves before it answers. A byte in that time, or a G10 that came
 * while the machine moved, puts the save off: until the machine is at rest and no byte went either way for 250 ms, or,
 * with a host that keeps reading, from 5 s at rest on, 20 to 30 ms after a byte. In the save the board hears nothing;
 * lost input raises ALARM 13. Bench, 2027-01-01: silent for 250 ms, then deaf for about 30 to 40 ms per changed value.
 */
import '../marker.ts';
import { AXES } from './motion.ts';
import { boardClock, boardTime, releaseTx, stall } from './edgeOutput.ts';
import type { EdgeState } from './edgeState.ts';

const HOST_WAIT_MS = 100;
const QUIET_MS = 250;
const SAVE_WAIT_MS = 5000;
const QUIET_MIN_MS = 20;
const QUIET_SLOT_MS = 10;

const moving = (board: EdgeState): boolean => board.cycle !== 'off' || !board.motion.runtimeIdle();
const perValue = (board: EdgeState): number => board.options.offsetSaveMs ?? 0;

/** Every offset of G54 to G59 that differs from the stored one is written. */
function save(board: EdgeState): void {
  let values = 0;
  for (let p = 54; p <= 59; p++) {
    for (const axis of AXES) {
      const name = `g${p}${axis}`;
      // An offset that was never stored is 0.
      if ((board.settings.eeprom[name] ?? 0) !== board.settings.num(name) && board.settings.persist(name)) values++;
    }
  }
  board.offsetsOwed = false;
  if (values > 0) stall(board, values * perValue(board), `${values} offsets`);
}

/** A G10 was run: save now, or remember that a save is owed. */
export function offsetsChanged(board: EdgeState): void {
  board.offsetsOwed = true;
  if (perValue(board) === 0) {
    save(board);
    return;
  }
  if (moving(board) || board.ring.count > 0) return;
  board.listening = boardClock(board).setTimeout(() => {
    save(board);
    endListening(board);
  }, HOST_WAIT_MS);
}

/** The 100 ms are over, or a byte came in. */
export function endListening(board: EdgeState): void {
  if (board.listening === undefined) return;
  boardClock(board).clearTimeout(board.listening);
  board.listening = undefined;
  releaseTx(board);
}

/** The main loop's part: a save that was put off. */
export function deferredSave(board: EdgeState): void {
  const now = boardTime(board);
  if (!board.offsetsOwed || moving(board)) {
    board.restSince = now;
    return;
  }
  const gap = now - board.lastByteAt;
  const polled = now - board.restSince >= SAVE_WAIT_MS && gap >= QUIET_MIN_MS && gap < QUIET_MIN_MS + QUIET_SLOT_MS;
  if (gap >= QUIET_MS || polled) save(board);
}
