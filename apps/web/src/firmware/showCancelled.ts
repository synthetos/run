import type { FlashView } from '../machine-worker/flashTypes.ts';

/** A mark alone guards the next Connect. Cancelling before bootloader entry needs no recovery. */
export function showCancelled(flash: FlashView | null) {
  return flash?.cancelled && (flash.restarting !== false || !flash.marked || (!flash.recoveryOffered && flash.message === null));
}
