/** Line and character mode input for the edge-next model. */
import '../marker.ts';
import { transmit } from './edgeOutput.ts';
import { CHAR, FW_BUILD, XOFF_LO, RX_HEADERS, RX_POOL_SIZE, RX_REQUESTED_SIZE, type GetsResult, type ReadResult, classifyLine, edge45007OrLater } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

// =====================================================================
// Line reading (xio)
// =====================================================================

/** `readline()`: line mode or character mode by `rxm` (@cite EN xio.c:342-385). */
export function readline(board: EdgeState, flags: 'ctrl' | 'both'): ReadResult {
  if (board.settings.num('rxm') === 1) return readlineLineMode(board, flags);
  return readlineCharMode(board, flags);
}

/**
 * @behaviour EN-RX-LINEMODE: `_readline_linemode()` (@cite EN xio.c:863-922).
 * Control lines are served before data lines (@cite EN xio.c:735-771).
 */
function readlineLineMode(board: EdgeState, flags: 'ctrl' | 'both'): ReadResult {
  // 1. free the PROCESSING buffer
  const processing = board.pool.findIndex((l) => l.state === 'processing');
  releaseProcessed(board, processing);
  // 2. resume a filling buffer (no more characters: go straight to step 6)
  let fill = true;
  if (board.filling) {
    const status = gets(board);
    if (status === 'EAGAIN') fill = false;
    else {
      board.filling = false;
      if (status === 'DAMAGED') return 'damaged';
      const before = board.pool.length;
      postLine(board, takePartial(board), status === 'OVERFLOW');
      // TinyG 1865f767 returns this control before allocating the next header.
      if ((board.firstAfterFlush || (board.options.build?.fb ?? FW_BUILD) >= 450.08) && board.pool[before]?.kind === 'ctrl') fill = false;
    }
  }
  // 3-5. take a free buffer and fill it
  if (fill && allocateBuffer(board)) {
    board.filling = true;
    const status = gets(board);
    if (status !== 'EAGAIN') {
      board.filling = false;
      if (status === 'DAMAGED') return 'damaged';
      postLine(board, takePartial(board), status === 'OVERFLOW');
    }
  }
  // pausecap/r2/test.txt:117-121: the first complete line after reclaiming fragments
  // with % occupies one header before speculative reads resume.
  if (board.pool.length) board.firstAfterFlush = false;
  return nextBuffer(board, flags);
}

function nextBuffer(board: EdgeState, flags: 'ctrl' | 'both'): ReadResult {
  // 6. next buffer to process: control first, then data
  const ctrl = board.pool.find((l) => l.state === 'full' && l.kind === 'ctrl');
  const pick = ctrl ?? (flags === 'both' ? board.pool.find((l) => l.state === 'full' && l.kind === 'data') : undefined);
  if (pick === undefined) return null;
  pick.state = 'processing';
  return { line: pick.text, overflow: pick.overflow };
}

// N117, TinyG xio.c:899-924. A newer filling buffer traps a processed
// question behind waiting data. Fragments retire when the base advances.
function releaseProcessed(board: EdgeState, index: number): void {
  if (index < 0) return;
  if ((board.options.build?.fb ?? FW_BUILD) < 450.08 && index > 0 && (board.filling || index < board.pool.length - 1)) {
    board.pool[index]!.state = 'fragment';
    return;
  }
  board.pool.splice(index, 1);
  while (board.pool[0]?.state === 'fragment') board.pool.shift();
}

function allocateBuffer(board: EdgeState): boolean {
  const used = board.pool.length;
  if (used >= RX_HEADERS) return false;
  const bytes = board.pool.reduce((n, l) => n + l.text.length + 1, 0);
  return RX_POOL_SIZE - bytes > RX_REQUESTED_SIZE;
}

function postLine(board: EdgeState, text: string, overflow: boolean): void {
  // _post_buffer() drops blank lines; an overlong line is posted flagged (@cite EN xio.c:599-629, :723-733)
  // Preserve a leading NUL until dispatch on .07, even when a valid command follows.
  const trimmed = edge45007OrLater(board.options.build?.fb) ? text.replace(/^[\x01-\x20]+/, '') : text.split('\0', 1)[0]!.replace(/^[\x01-\x20]+/, '');
  if (trimmed === '' && !overflow) return;
  board.pool.push({ text: trimmed, kind: classifyLine(trimmed), overflow, state: 'full' });
}

/** `_readline_charmode()` (@cite EN xio.c:972-1021): a data line read while only control is wanted is held. */
function readlineCharMode(board: EdgeState, flags: 'ctrl' | 'both'): ReadResult {
  // E164: character-mode footers report every byte read since the previous reply, blank lines included
  // (@cite EN controller.c:281-288). A line counts when readline hands it over.
  if (board.charHeld !== null) {
    if (flags !== 'both') return null;
    const held = board.charHeld;
    board.charHeld = null;
    board.linelen += held.text.length + 1;
    return { line: held.text, overflow: false };
  }
  const status = gets(board);
  if (status === 'EAGAIN') return null;
  if (status === 'DAMAGED') return 'damaged'; // a damaged line has no length (@cite EN xio.c:988-992)
  const text = takePartial(board);
  if (status === 'OVERFLOW') {
    board.linelen += text.length + 1;
    return { line: text, overflow: true };
  }
  if (text === '' || classifyLine(text) === 'ctrl' || flags === 'both') {
    board.linelen += text.length + 1;
    return text === '' ? null : { line: text, overflow: false }; // a blank line is counted and gets no reply
  }
  board.charHeld = { text };
  return null;
}

function takePartial(board: EdgeState): string {
  const t = board.partial;
  board.partial = '';
  board.partialOverflow = false;
  return t;
}

/**
 * `_gets_helper()` (@cite EN xio/xio_usart.c:263-372): read characters
 * until a line end, marking lines that lost bytes (E162).
 */
function gets(board: EdgeState): GetsResult {
  for (;;) {
    if (board.gapReport) {
      board.gapReport = false;
      board.partial = '';
      return 'DAMAGED';
    }
    const atMark = board.flushMarked && board.ring.headSeq() !== undefined && (board.ring.headSeq() as number) > board.flushMark;
    if (atMark || board.ring.count === 0) return 'EAGAIN';
    const { byte, seq } = board.ring.shift() as { byte: number; seq: number };
    resumeInput(board);
    const { gap, eol } = trackLoss(board, byte, seq);
    if (gap && !eol) {
      board.partial = '';
      board.lineDamaged = true;
      return 'DAMAGED';
    }
    const result = appendByte(board, byte, gap, eol);
    if (result !== null) return result;
  }
}

/** A byte was lost after the last one stored (@cite EN xio/xio_usb.c:173-189). */
export function noteLoss(board: EdgeState): void {
  if (!board.rxLost) {
    board.rxLost = true;
    board.lostFirst = board.ring.lastStoredSeq;
  }
  board.lostLast = board.ring.lastStoredSeq;
  if (board.ring.count === 0) lossAtReader(board);
}

/**
 * A loss with nothing left in the ring (a forced-overrun fault, or input that came while offsets were saved; a real
 * overrun needs a full ring): the reader is told at once, as the firmware would be at the last kept byte.
 */
function lossAtReader(board: EdgeState): void {
  board.rxLost = false;
  if (board.partial.length > 0 || board.filling) {
    board.gapReport = true;
    board.lineDamaged = true;
  } else {
    board.gapReport = !board.lineDamaged;
    board.lineDamaged = true;
  }
}

/** XON once the ring drains below the low-water mark (x_flow). */
function resumeInput(board: EdgeState): void {
  if (board.xoffSent && board.ring.count < XOFF_LO) {
    board.xoffSent = false;
    transmit(board, [CHAR.XON]);
  }
}

function trackLoss(board: EdgeState, byte: number, seq: number) {
  let lostOpenNow = false;
  let lostCloseNow = false;
  let lostInside = false;
  if (board.rxLost && !board.lostOpen && seq === board.lostFirst) {
    board.lostOpen = true;
    lostOpenNow = true;
  }
  if (board.lostOpen) {
    lostInside = true;
    if (seq === board.lostLast) {
      board.lostOpen = false;
      board.rxLost = false;
      lostCloseNow = true;
    }
  }
  const eol = byte === CHAR.CR || byte === CHAR.LF;
  const gap = lostOpenNow || lostCloseNow;
  if (lostInside && (!lostOpenNow || !eol)) board.lineDamaged = true;
  return { gap, eol };
}

function appendByte(board: EdgeState, byte: number, gap: boolean, eol: boolean): GetsResult | null {
  const damaged = board.lineDamaged;
  if (board.partialOverflow || board.partial.length >= RX_REQUESTED_SIZE) {
    board.partialOverflow = true;
    if (!eol) return null; // drain the rest of an overlong line (E087)
    board.partial = board.partial.slice(0, RX_REQUESTED_SIZE - 1);
    board.lineDamaged = gap;
    board.gapReport = gap && !damaged;
    return damaged ? 'DAMAGED' : 'OVERFLOW';
  }
  if (eol) {
    board.lineDamaged = gap;
    board.gapReport = gap && !damaged;
    return damaged ? 'DAMAGED' : 'EOL';
  }
  board.partial += String.fromCharCode(byte);
  return null;
}
