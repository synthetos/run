import { showCancelled } from '../firmware/showCancelled.ts';
import { h, type ComponentChild } from 'preact';
import type { UpdateView } from './updateView.ts';
import { w49 } from '@synthetos/safety';
import { ConfirmFlash, Progress } from '../firmware/FlashViews.tsx';
import type { ReleaseImage } from '../workspace/model.ts';

export function checklistStep(
  { state, act, controller, connected, lost, bootloader, workRefusal }: UpdateView,
  image: ReleaseImage | null,
  setImage: (image: null) => void,
): ComponentChild {
  const m = state.message;
  return image && m && !lost && workRefusal === null && (connected || bootloader)
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'checklist' },
        h('h2', null, '3. Check before updating'),
        state.checklistBackup
          ? h(
              'div',
              null,
              h('p', null, 'Download the settings backup before ticking the checklist.'),
              h(
                'button',
                { onClick: () => controller?.downloadBackup(state.checklistBackup!), 'data-action': 'checklist-backup' },
                'Download settings backup',
              ),
            )
          : null,
        h(ConfirmFlash, {
          openUpdate: true,
          view: { message: m },
          target: { kind: 'release', image },
          onCancel: () => setImage(null),
          onConfirm: () => {
            const chosen = image;
            setImage(null);
            act(() => controller!.hub!.actions.updateRelease(chosen));
          },
        }),
      )
    : null;
}

export function backupStep({ state, controller }: UpdateView): ComponentChild {
  return state.backup
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'backup' },
        h('h2', null, '4. Your backup'),
        h(
          'p',
          null,
          state.backup.file
            ? 'Your settings backup is saved on this computer. Download a copy before continuing.'
            : 'No readable firmware is running. Run will save the raw EEPROM and firmware before writing anything.',
        ),
        state.backup.file ? h('button', { onClick: () => controller?.downloadBackup() }, 'Download backup') : null,
        h(
          'div',
          { class: 'update-actions' },
          h('button', { onClick: () => controller?.answerBackup(false) }, 'Cancel'),
          h(
            'button',
            { class: 'primary', onClick: () => controller?.answerBackup(true), 'data-action': 'backup-continue' },
            'Continue with update',
          ),
        ),
      )
    : null;
}

export function progressStep({ busy, flash, act, controller }: UpdateView): ComponentChild {
  return busy && flash
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'progress' },
        h('h2', null, '5. Updating your board'),
        h(Progress, { flash }),
        flash.phase === 'recovery' && flash.countdown !== null
          ? h('p', { role: 'alert', 'data-safety': 'W49' }, w49({ seconds: flash.countdown }))
          : null,
        h('p', null, 'Keep USB connected. Keep spindle mains off.'),
        flash.cancelling ? h('p', { role: 'status' }, 'Stopping') : (flash.phase === 'recovery' ? flash.canCancel !== false : flash.canCancel !== false && !flash.wrote && flash.phase !== 'reconnecting')
          ? h('button', { onClick: () => act(() => controller!.hub!.actions.cancel()) }, 'Cancel update')
          : null,
      )
    : null;
}

export function recoveryStep({ flash, act, controller }: UpdateView): ComponentChild {
  if (flash && showCancelled(flash)) {
    return h('section', { class: 'update-card', 'data-step': 'cancelled' },
      h('h2', null, 'Update cancelled'),
      h('p', { role: 'status' }, flash.restarting ? 'Nothing was changed. The board is starting again.' :
        'Nothing was changed. Connect to use your board again.'));
  }
  return flash?.phase === 'failed' && flash.bannerWait?.phase !== 'waiting'
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'recovery' },
        h('h2', null, 'Update stopped'),
        h('p', { role: 'alert' }, flash.message),
        h('p', null, 'Keep spindle mains off. Follow the recovery instructions before trying again.'),
        flash.recoveryOffered
          ? h('button', { onClick: () => act(() => controller!.hub!.actions.recover()) }, 'Try the update again')
          : null,
      )
    : null;
}
