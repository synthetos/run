/** Realtime byte traps and RX buffering for the edge-next model. */
import '../marker.ts';
import { wake } from './edgeController.ts';
import { freezeThenReset } from './edgeBoot.ts';
import { lossAtReader } from './edgeReader.ts';
import { requestFeedhold, requestEndHold, requestQueueFlush } from './edgeMachine.ts';
import { transmit, drainTx, recordEvent } from './edgeOutput.ts';
import { CHAR, XOFF_HI } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

export function trapRealtime(board: EdgeState, byte: number): boolean {
  // @behaviour EN-RT-TRAP
  if (byte === CHAR.RESET) {
    // @behaviour EN-RT-RESET: hw_hard_reset() straight from the ISR (:201-204): interrupts off, the
    // watchdog resets the chip ~15 ms later (@cite EN hardware.c:155-162). A stalled main loop cannot defer it.
    recordEvent(board, '^X: hard reset from the RX ISR');
    freezeThenReset(board);
    return true;
  }
  if (byte === CHAR.FEEDHOLD) {
    requestFeedhold(board); // :205-208
    wake(board);
    return true;
  }
  if (byte === CHAR.KILL) {
    board.jobKillRequested = true; // :168-171, raised from the main loop (canonical_machine.c:1997-2005)
    wake(board);
    return true;
  }
  if (!board.rxInLine && byte === CHAR.FLUSH) {
    // @behaviour EN-RT-FLUSH: line boundary only (:217-225)
    requestQueueFlush(board);
    if (board.queueFlushInput) {
      board.flushMarked = true;
      board.flushMark = board.ring.lastStoredSeq;
    }
    wake(board);
    return true;
  }
  if (!board.rxInLine && byte === CHAR.END_HOLD) {
    requestEndHold(board); // :222-225
    wake(board);
    return true;
  }
  if (byte === CHAR.ENQ) {
    board.enquiryRequested = true; // :226-229
    wake(board);
    return true;
  }
  return false;
}

export function bufferByte(board: EdgeState, byte: number, overrun: boolean): void {
  if (board.settings.num('ex') === 1) {
    // Host flow control toward us (:230-240). EN re-enables TX on XON: no deadlock.
    if (byte === CHAR.XOFF) {
      board.hostXoff = true;
      return;
    }
    if (byte === CHAR.XON) {
      board.hostXoff = false;
      drainTx(board);
      return;
    }
  }
  if (byte === CHAR.CR || byte === CHAR.LF) board.rxInLine = false;
  else if (byte !== 0x20 && byte !== 0x09) board.rxInLine = true; // :248-253

  // @behaviour EN-RX-RING
  if (board.ring.push(byte, overrun)) {
    // @behaviour EN-RX-XOFF (:262-264)
    if (board.settings.num('ex') === 1 && !board.xoffSent && board.ring.count > XOFF_HI) {
      board.xoffSent = true;
      transmit(board, [CHAR.XOFF]);
    }
  } else {
    // @behaviour EN-E162: remember where input was lost (:265-271, :173-189)
    if (!board.rxLost) {
      board.rxLost = true;
      board.lostFirst = board.ring.lastStoredSeq;
    }
    board.lostLast = board.ring.lastStoredSeq;
    if (board.ring.count === 0) lossAtReader(board);
  }
  wake(board);
}
