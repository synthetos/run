import type { BootloaderLink } from '@synthetos/machine';
import type { BootloaderMark } from './bootloaderMark.ts';
import type { FlashLifecycle } from './flashLifecycle.ts';
import { bannerClears } from './markedConnect.ts';
import { BOOTLOADER_ADVICE, PORT_STUCK_ADVICE } from './bootloaderAdvice.ts';

const CANCEL_START_MS = 15_000;

/** No exit command: after the last backup read, let xboot's watchdog restart the board. */
export async function cancelledUpdate(state: FlashLifecycle, link: BootloaderLink, mark: BootloaderMark) {
  link.armFirmwareBanner();
  state.set({ phase: 'failed', cancelled: true, cancelling: false, restarting: true, canCancel: false });
  const started = await link.waitForFirmwareBanner(CANCEL_START_MS) && bannerClears(mark, link.firmwareBanner);
  if (!(await link.close())) return { restarting: false, marked: true, message: PORT_STUCK_ADVICE, recoveryOffered: true };
  if (started) await state.deps.marks.clear(mark);
  return { restarting: false, marked: !started, message: started ? null : BOOTLOADER_ADVICE, recoveryOffered: !started };
}
