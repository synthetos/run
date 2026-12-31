/**
 * Board → Firmware → Update: the cards for a failed, recovering or finished update (FirmwareViews.ts places them).
 * Each says only what Run knows, and says each thing once (owner reports 2026-11-19 and 2026-11-20).
 */
import { h, type ComponentChild } from 'preact';
import { uiLevel } from '../jobWorkflow.ts';
import { BOOTLOADER_ADVICE, PORT_STUCK_ADVICE } from '../../machine-worker/bootloaderAdvice.ts';
import { w28, w49 } from '@synthetos/safety';
import type { FlashView } from '../../machine-worker/flashService.ts';
import { signalText } from '../../shell/signal.tsx';
import type { WorkspaceModel } from '../model.ts';

type Actions = WorkspaceModel['actions']['value'];

/** The flash view the Update part shows: none while it only notes another board's mark (BootloaderMarkNote shows that). */
export function shownFlash(flash: FlashView | null | undefined): FlashView | null {
  return flash === null || flash === undefined || flash.elsewhere !== undefined ? null : flash;
}

/** The view already says the board may be in its bootloader: its message (the advice), or the mark note. */
function recoveryMessage(detail: string): string {
  // Leave the original diagnostic in the worker transcript.
  return /NetworkError: (?:the device has been lost|no device)|the USB link dropped/i.test(detail)
    ? 'The connection to the board is lost.' : detail;
}

function saysBootloader(flash: FlashView): boolean {
  return flash.marked === true || (flash.message ?? '').includes('may still be in its bootloader');
}

/** A failed update that offers no recovery: what stopped it, then Dismiss. */
export function FlashFailedCard({ flash, actions }: { readonly flash: FlashView; readonly actions: Actions }): ComponentChild {
  const advice = uiLevel.value.value === 'advanced' ? flash.message :
    [PORT_STUCK_ADVICE, BOOTLOADER_ADVICE].find(text => flash.message?.includes(text));
  const fine = flash.wrote ? 'Pages were written: use recovery.' : saysBootloader(flash) ? null : 'The board may still be in its bootloader.';
  return h('section', { class: 'fw-sheet fw-body', 'data-region': 'flash-failed' },
    h('header', null, h('h2', null, 'Update stopped')),
    advice && h('p', { role: 'alert' }, advice),
    fine === null ? null : h('p', { class: 'fine' }, fine),
    h('button', { type: 'button', class: 'small', 'data-action': 'flash-dismiss', onClick: () => void actions?.firmware?.dismiss() }, 'Dismiss'));
}

function recoveryTitle(flash: FlashView, waiting: boolean, tag: ComponentChild) {
  const write = flash.writePage;
  const amount = write ? write.done / write.of : 0;
  return [
    h('div', { class: 'fw-done-title' }, h('span', { class: 'fw-dial pending', 'aria-hidden': true,
      style: { background: 'conic-gradient(var(--muted) ' + amount * 100 + '%, var(--rule) 0)' } }),
      h('h2', null, waiting ? 'Waiting for the board' : 'Update stopped'), tag),
    write && uiLevel.value.value === 'advanced' && h('p', { class: 'fine' },
      "Stopped while writing: page " + (write.done + 1) + " of " + write.of + ". The backups from before this update are kept."),
  ];
}

/** Recovery after a failed update: what happened first, then the way out, then W28. */
export function RecoveryCard({ flash, actions }: { readonly flash: FlashView; readonly actions: Actions }): ComponentChild {
  const waiting = flash.phase === 'recovery';
  const stuck = flash.message === PORT_STUCK_ADVICE;
  // Only a run that wrote to the flash can have left the board without firmware. Run knows only what it wrote: a
  // board found in its bootloader may hold no firmware either way.
  const tag = flash.wrote ? h('span', { class: 'tag danger' }, 'No firmware running') : h('span', { class: 'tag warn', 'data-recovery-wrote': 'false' }, 'Nothing written');
  return h('section', { class: 'fw-sheet fw-body flash-recovery', 'data-region': 'flash-recovery' },
    recoveryTitle(flash, waiting, tag),
    flash.wrote ? null : h('p', null, 'Run wrote nothing.'),
    flash.message === null ? null : h('p', { role: 'alert' }, recoveryMessage(flash.message)),
    waiting && flash.countdown !== null ? h('p', { class: 'recovery-count', role: 'alert', 'data-safety': 'W49' }, w49({ seconds: flash.countdown ?? 0 })) : waiting || stuck ? null : h('p', null, 'Check the cable, then try the update again.'),
    h('p', { class: 'flash-danger', 'data-safety': 'W28' }, ...signalText(w28())),
    // Run only waits here (ESC and S, nothing written): Cancel ends the wait and frees the port; the mark stays.
    waiting && flash.canCancel !== false ? h('button', { type: 'button', class: 'small', 'data-action': 'flash-cancel', disabled: actions?.firmware === undefined, onClick: () => void actions?.firmware?.cancel() }, 'Cancel') : null,
    waiting || stuck ? null : h('button', { type: 'button', class: 'primary wide', 'data-machine-control': 'flash', 'data-action': 'flash-recover', disabled: actions?.firmware === undefined, onClick: () => void actions?.firmware?.recover() }, 'Try the update again'));
}
