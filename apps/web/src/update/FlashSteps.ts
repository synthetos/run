import { showCancelled } from '../firmware/showCancelled.ts';
import { h, type ComponentChild } from 'preact';
import type { UpdateView } from './updateView.ts';
import { w28, w49 } from '@synthetos/safety';
import { ConfirmFlash, Progress } from '../firmware/FlashViews.tsx';
import type { ReleaseImage } from '../workspace/model.ts';
import { UpdateProgress } from '../workspace/views/firmware/UpdateProgress.tsx';
import { stepOf } from '../workspace/views/firmware/updateSteps.ts';
import { CancelledCard } from '../workspace/views/firmware/CancelledCard.tsx';
import { BOOTLOADER_ADVICE, PORT_STUCK_ADVICE } from '../machine-worker/bootloaderAdvice.ts';
import { signalText } from '../shell/signal.tsx';
import { connectButton } from './StartCard.ts';
import { backupBlocked } from '../live/backup.ts';
import { checklistTakesBackup } from './checklistBackup.ts';

const sheet = (step: string, ...body: ComponentChild[]) =>
  h('section', { class: 'fw-sheet', 'data-step': step }, h('div', { class: 'fw-body' }, ...body));

const foot = (...actions: ComponentChild[]) => actions.some(Boolean) ? h('div', { class: 'fw-foot' }, ...actions) : null;

/** A stopped update with no link: the card's own Connect (the start card stays away, one card at a time). A board
 *  found in its bootloader has its own actions instead. */
function reconnect(view: UpdateView): ComponentChild {
  return !view.connected && !view.busy && !view.bootloader ? connectButton(view) : null;
}

export function checklistStep(
  { state, act, controller, connected, lost, bootloader, workRefusal }: UpdateView,
  image: ReleaseImage | null,
  setImage: (image: null) => void,
): ComponentChild {
  const m = state.message;
  const backup = state.checklistBackup;
  return image && m && !lost && workRefusal === null && (connected || bootloader)
    ? h('section', { class: 'fw-sheet update-checklist', 'data-step': 'checklist' },
      h('div', { class: 'fw-body' },
        h('h2', null, 'Check before updating'),
        backup
          ? h('div', { class: 'update-row update-backup' },
            h('p', null, 'Download the settings backup before ticking the checklist.'),
            h('button', { type: 'button', onClick: () => controller?.downloadBackup(backup), 'data-action': 'checklist-backup' }, 'Download settings backup'))
          : null,
        h(ConfirmFlash, {
          openUpdate: true,
          wide: true,
          view: { message: m },
          target: { kind: 'release', image },
          // Locked in the same render the backup goes away (a new connection clears it); a board in its bootloader has none.
          ...(checklistTakesBackup(m) ? { backupDownloaded: backup !== null && state.checklistDownloaded } : {}),
          onCancel: () => setImage(null),
          onConfirm: () => {
            const chosen = image;
            setImage(null);
            act(() => controller!.hub!.actions.updateRelease(chosen));
          },
        })))
    : null;
}

/** The recovery wait keeps its own card and words (W49); every other phase is the tab's progress card. */
function recoveryWait({ flash, act, controller }: UpdateView): ComponentChild {
  if (!flash) return null;
  const cancel = flash.cancelling ? h('p', { role: 'status' }, 'Stopping') : flash.canCancel !== false
    ? h('button', { type: 'button', onClick: () => act(() => controller!.hub!.actions.cancel()) }, 'Cancel update') : null;
  return sheet('progress',
    h('h2', null, 'Updating your board'),
    h(Progress, { flash }),
    flash.countdown !== null ? h('p', { role: 'alert', 'data-safety': 'W49' }, w49({ seconds: flash.countdown })) : null,
    h('p', { 'data-safety': 'W28' }, ...signalText(w28())),
    h('p', null, 'Keep USB connected.'),
    cancel);
}

export function progressStep(view: UpdateView): ComponentChild {
  const { busy, flash, act, controller } = view;
  if (!busy || !flash) return null;
  if (stepOf(flash.phase) === null) return recoveryWait(view);
  return h('div', { 'data-step': 'progress' },
    h(UpdateProgress, { flash, advanced: false, cancel: () => act(() => controller!.hub!.actions.cancel()) }));
}

/** The board may be in its bootloader with no link: W28 and the advice, then Connect. */
export function disconnectedRecovery(view: UpdateView): ComponentChild {
  return (view.state.bootloaderDisconnected || view.flash?.message === PORT_STUCK_ADVICE) && !view.bootloader && !view.flash?.bannerWait
    ? h('section', { class: 'fw-sheet', 'data-step': 'recovery' },
      h('div', { class: 'fw-body' },
        h('h2', null, 'Update stopped'),
        h('p', { 'data-safety': 'W28' }, ...signalText(w28())),
        h('p', { role: 'alert' }, view.flash?.message === PORT_STUCK_ADVICE ? PORT_STUCK_ADVICE : BOOTLOADER_ADVICE)),
      foot(reconnect(view)))
    : null;
}

export function cancelledStep(view: UpdateView): ComponentChild {
  const { flash, connected, controller, state } = view;
  return flash && showCancelled(flash) && !connected
    ? h('div', { 'data-step': 'cancelled' },
      h(CancelledCard, { flash, connect: controller === null || state.connecting ? undefined : () => void controller.connect() }))
    : null;
}

export function recoveryStep(view: UpdateView): ComponentChild {
  const { flash, act, controller } = view;
  return flash && !showCancelled(flash) && flash.phase === 'failed' && flash.bannerWait?.phase !== 'waiting'
    ? h('section', { class: 'fw-sheet', 'data-step': 'recovery' },
      h('div', { class: 'fw-body' },
        h('h2', null, 'Update stopped'),
        h('p', { role: 'alert' }, flash.message),
        // A board in its bootloader has its own card, which says W28.
        view.bootloader ? null : h('p', { 'data-safety': 'W28' }, ...signalText(w28())),
        h('p', null, 'Follow the recovery instructions before trying again.')),
      foot(
        flash.recoveryOffered ? h('button', { type: 'button', onClick: () => act(() => controller!.hub!.actions.recover()) }, 'Try the update again') : null,
        reconnect(view)))
    : null;
}

/** The link dropped: the board's old reading is not shown as current. Disconnect is in the top bar. */
export function lostStep({ lost, connected, state }: UpdateView): ComponentChild {
  return lost && connected ? sheet('lost', h('p', { role: 'alert' }, backupBlocked(state.message?.snapshot ?? null))) : null;
}

/** Connect on a marked board: listening for the banner. The words are the page's own. */
export function bannerStep({ flash, controller }: UpdateView): ComponentChild {
  return flash?.bannerWait?.phase === 'waiting'
    ? sheet('banner',
      h('p', { 'data-safety': 'W28' }, ...signalText(w28())),
      h('p', null, 'Press the Reset button on the board now (or switch the board’s power off and on, keeping USB connected).'),
      h('p', { role: 'status' }, `Run is listening for the board to start: ${flash.bannerWait.seconds} s.`),
      h('button', { type: 'button', onClick: () => void controller?.hub?.actions.cancel() }, 'Cancel'))
    : null;
}
