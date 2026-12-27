/** Wire encoding and transmission for the 440.21 model. */
import '../marker.ts';
import type { DeviceIo } from '../device.ts';
import type { SideEffect } from './common.ts';
import { fixed, serialize, type OutObject } from './output.ts';
import { T, TX_CAPACITY, JV_MESSAGES, FW_BUILD, FW_VERSION, HW_PLATFORM, HW_VERSION, checksum440 } from './tgDefinitions.ts';
import type { TgState } from './tgState.ts';

/**
 * `json_print_response()` (@cite TG json_parser.c:479-552).
 * @behaviour TG-FOOTER: `[1,status,line length + 1,checksum]`, the checksum
 * a 31× rolling hash mod 9999 of the output up to the last comma (@cite TG util.c:255-266).
 */
export function respond(board: TgState, status: number, body: OutObject): void {
  const jv = board.settings.num('jv');
  if (jv === 0) return;
  const relaxed = board.settings.num('js') === 0;
  const q = (k: string): string => (relaxed ? k : `"${k}"`);
  const head = `{${q('r')}:${serialize(body, relaxed)},${q('f')}:[1,${status},${board.linelen},`;
  board.linelen = 0;
  println(board, `${head}${checksum440(head.slice(0, -1))}]}`);
}

/**
 * `_startup_helper()` (@cite TG report.c:88-103): fv, fb, hp, hv, id and msg
 * through `json_print_response`, so `jv` and `js` apply. `filtered` is true
 * once the machine is past INITIALIZING: then `msg` (NV_TYPE_MESSAGE) is
 * dropped below jv=2 (JV_MESSAGES), while the config values stay (the config
 * filter is commented out, @cite TG json_parser.c:490-511).
 */
export function banner(board: TgState, status: number, msg: string, filtered: boolean): void {
  const identity: OutObject = { fv: fixed(FW_VERSION, 3), fb: fixed(FW_BUILD, 2), hp: HW_PLATFORM, hv: HW_VERSION, id: board.options.id ?? 'SIM-TG-0001' };
  const body: OutObject = filtered && board.settings.num('jv') < JV_MESSAGES ? identity : { ...identity, msg };
  board.linelen = 0;
  respond(board, status, body);
}

/** `rpt_exception()` (@cite TG report.c:57-69). */
export function exception(board: TgState, status: number): void {
  const name = Object.entries(T.status).find(([, c]) => c === status)?.[0] ?? 'ERROR';
  println(board, serialize({ er: { fb: fixed(FW_BUILD, 2), st: status, msg: name } }, board.settings.num('js') === 0));
}

export function textPrompt(board: TgState): void {
  println(board, `tinyg [${board.gm.units}] ok>`);
}

export function println(board: TgState, s: string): void {
  transmit(board, Array.from(s + '\n', (ch) => ch.charCodeAt(0)));
  board.progress++;
}

export function transmit(board: TgState, bytes: number[]): void {
  const io = board.io;
  if (io === undefined) return;
  if (board.txStalled || board.hostXoff) {
    // Held in the TX buffer; beyond its capacity the print blocks the main loop (loopBlocked()).
    board.txHeld.push(...bytes.slice(0, Math.max(0, TX_CAPACITY - board.txHeld.length)));
    return;
  }
  io.transmit(Uint8Array.from(bytes));
}

export function sideEffect(board: TgState, what: SideEffect['what'], via: string): void {
  board.device.sideEffects.push({ t: boardTime(board), what, via });
  recordEvent(board, `${what} via ${via}`);
}

export function recordEvent(board: TgState, note: string): void {
  board.io?.event(note);
}

export function boardClock(board: TgState): DeviceIo['clock'] {
  if (board.io === undefined) throw new Error('model is not attached to an endpoint');
  return board.io.clock;
}

export function boardTime(board: TgState): number {
  return board.io?.clock.now() ?? 0;
}
