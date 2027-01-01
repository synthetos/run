/** Response serialization, EEPROM stalls and serial output for the edge-next model. */
import '../marker.ts';
import type { DeviceIo } from '../device.ts';
import type { SideEffect } from './common.ts';
import { fixed, serialize, type OutObject, type OutValue } from './output.ts';
import { T, ST, CHAR, RX_HEADERS, OUTPUT_BUFFER_LEN, FW_BUILD, FW_VERSION, HW_PLATFORM, HW_VERSION } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

/** Free line headers, as footer revision 3 reports them (@cite EN xio.c:502). */
function freeHeaders(board: EdgeState): number {
  return RX_HEADERS - board.pool.length - (board.filling ? 1 : 0);
}

// =====================================================================
// Output
// =====================================================================

export function relaxedJson(board: EdgeState): boolean {
  return board.settings.num('js') === 0;
}

/**
 * A response line (@cite EN json_parser.c:890-983). @behaviour EN-FOOTER:
 * line mode prints `[3,status,free line headers]`; character mode
 * `[2,status,bytes read since the previous reply]` (E164).
 */
export function respond(board: EdgeState, status: number, body: OutObject, { tid, forceBody = false, msg }: { tid: number | undefined; forceBody?: boolean; msg?: string }): void {
  const jv = board.settings.num('jv');
  if (jv === 0) {
    board.linelen = 0;
    return;
  }
  let shown: OutObject = body;
  if (!forceBody && status === 0 && jv < 3) shown = {};
  const charMode = board.settings.num('rxm') === 0;
  const rev = charMode ? 2 : 3;
  const field3 = charMode ? board.linelen : freeHeaders(board);
  if (charMode) board.linelen = 0;
  const relaxed = relaxedJson(board);
  const q = (k: string): string => (relaxed ? k : `"${k}"`);
  const tidPart = tid !== undefined ? `,${q('tid')}:${tid}` : '';
  const msgPart = msg === undefined ? '' : `,${q('msg')}:${JSON.stringify(msg)}`;
  const line = `{${q('r')}:${serialize(shown, relaxed)}${tidPart}${msgPart},${q('f')}:[${rev},${status},${field3}]}`;
  // @behaviour EN-REPLY-OVERFLOW: a reply that does not fit the 512-byte output buffer loses its body; the
  // line still gets `{"r":{},..}` with its tid and footer, and an OK becomes 13 (@cite EN json_parser.c:973-979,
  // controller.h:32). The command has already run. Model approximation: the line plus LF and NUL must fit.
  if (line.length + 2 > OUTPUT_BUFFER_LEN) {
    const lost = status === 0 ? ST('BUFFER_FULL') : status;
    println(board, `{${q('r')}:{}${tidPart},${q('f')}:[${rev},${lost},${field3}]}`);
    return;
  }
  println(board, line);
}

export function respondGcode(board: EdgeState, status: number, line: string): void {
  // @behaviour EN-GC-ECHO: the gc echo is NV_TYPE_GCODE, dropped unless jv=5 whatever the status: the filter
  // runs for every response once the machine is not INITIALIZING, and for every error (@cite EN json_parser.c:916-930).
  const jv = board.settings.num('jv');
  const body: Record<string, OutValue> = {};
  if (jv >= 5) body['gc'] = line;
  if (jv >= 4 && board.gm.linenum > 0 && status === 0) body['n'] = board.gm.linenum;
  respond(board, status, body, { tid: undefined, forceBody: true });
}

/** `rpt_exception()` (@cite EN report.c:146-161). Returns the status. */
export function exception(board: EdgeState, status: number, msg: string): number {
  const name = status === 203 ? 'Limit hit [$clear to reset]' : Object.entries(T.status).find(([, c]) => c === status)?.[0] ?? 'ERROR';
  println(board, serialize({ er: { fb: fixed(board.options.build?.fb ?? FW_BUILD, 2), st: status, msg: `${name} - ${msg}` } }, relaxedJson(board)));
  return status;
}

export function banner(board: EdgeState, msg: string): void {
  const sr: OutObject = {
    fv: fixed(board.options.build?.fv ?? FW_VERSION, 3),
    fb: fixed(board.options.build?.fb ?? FW_BUILD, 2),
    hp: HW_PLATFORM,
    hv: board.options.build?.hv ?? HW_VERSION,
    id: board.options.id ?? 'SIM-EN-0001',
    msg,
  };
  println(board, serialize({ sr }, false));
}

export function textPrompt(board: EdgeState): void {
  // Text-mode output is a model approximation: only "this is text, not JSON" is claimed.
  println(board, `tinyg [${board.gm.units}] ok>`);
}

export function println(board: EdgeState, s: string): void {
  board.hbQuietSince = boardTime(board); // a byte out restarts the heartbeat interval (@cite EN runtime.c:57-60)
  board.lastByteAt = boardTime(board) + ((s.length + 1) * 10_000) / board.device.baudRate; // ten bits a byte
  transmit(board, Array.from(s + '\n', (ch) => ch.charCodeAt(0)));
  board.progress++;
}

export function eepromBusy(board: EdgeState): boolean {
  return boardTime(board) < board.eepromBusyUntil;
}

/** A persisted write changed EEPROM: the board stalls; its answer goes out when the stall ends. */
export function eepromStall(board: EdgeState, key: string): void {
  const ms = board.options.eepromWriteMs ?? 0;
  if (ms > 0) stall(board, ms, key);
}

/** The board writes `what` to EEPROM for `ms`: it neither hears nor says anything. */
export function stall(board: EdgeState, ms: number, what: string): void {
  board.device.eepromWrites++;
  board.eepromBusyUntil = boardTime(board) + ms;
  recordEvent(board, `EEPROM write of ${what}: stalled for ${ms} ms`);
  const clock = boardClock(board);
  const flush = (): void => {
    // A timer can wake early, or another write can extend the stall.
    const remaining = board.eepromBusyUntil - clock.now();
    if (remaining > 0) {
      clock.setTimeout(flush, remaining);
      return;
    }
    releaseTx(board);
  };
  clock.setTimeout(flush, ms);
}

/** What the board wanted to say while it was busy goes out, unless it is busy again. */
export function releaseTx(board: EdgeState): void {
  const held = board.eepromTx;
  board.eepromTx = [];
  if (held.length > 0) transmit(board, held);
  board.wake();
}

export function transmit(board: EdgeState, bytes: number[]): void {
  const io = board.io;
  if (io === undefined) return;
  if (eepromBusy(board) || board.listening !== undefined) {
    board.eepromTx.push(...bytes);
    return;
  }
  if (board.hostXoff && !(bytes.length === 1 && (bytes[0] === CHAR.XON || bytes[0] === CHAR.XOFF))) {
    board.txHeld.push(...bytes);
    return;
  }
  io.transmit(Uint8Array.from(bytes));
}

export function drainTx(board: EdgeState): void {
  if (board.txHeld.length === 0) return;
  const held = board.txHeld;
  board.txHeld = [];
  transmit(board, held);
}

export function sideEffect(board: EdgeState, what: SideEffect['what'], via: string): void {
  board.device.sideEffects.push({ t: boardTime(board), what, via });
  recordEvent(board, `${what} via ${via}`);
}

export function recordEvent(board: EdgeState, note: string): void {
  board.io?.event(note);
}

export function boardClock(board: EdgeState): DeviceIo['clock'] {
  if (board.io === undefined) throw new Error('model is not attached to an endpoint');
  return board.io.clock;
}

export function boardTime(board: EdgeState): number {
  return board.io?.clock.now() ?? 0;
}
