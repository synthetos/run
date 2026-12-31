/** The open page's view: firmware and its required restore only. */
import { UpdateReleaseChoices } from './ReleaseChoices.tsx';
import { h, type ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { type FirmwareRelease } from '@synthetos/protocol';
import { BOOTLOADER_ADVICE, PORT_STUCK_ADVICE } from '../machine-worker/bootloaderAdvice.ts';
import { boardText, w28 } from '@synthetos/safety';
import { signalText } from '../shell/signal.tsx';
import { DownloadCard } from '../firmware/FlashViews.tsx';
import { updateView, type UpdateView } from './updateView.ts';
import { restoreStep, confirmRestore, doneStep, savedBackups } from './RestoreSteps.ts';
import { checklistStep, backupStep, progressStep, recoveryStep } from './FlashSteps.ts';
import { bootloaderHardwareVersions } from '../firmware/bootloaderHardware.ts';
import type { ReleaseImage } from '../workspace/model.ts';
import { backupBlocked } from '../live/backup.ts';
import { initialUpdateState, type UpdateController } from './controller.ts';

function browserAdvice(failure: string | null): ComponentChild {
  if (failure !== null) return null;
  return h(
    'section',
    { class: 'update-card', 'data-step': 'unsupported' },
    h('h2', null, 'Use Chrome or Edge on a desktop computer'),
    h('p', null, 'This browser cannot connect to a USB serial board. Open this page in Chrome or Edge.'),
  );
}

function disconnectedRecovery(view: UpdateView): ComponentChild {
  return (view.state.bootloaderDisconnected || view.flash?.message === PORT_STUCK_ADVICE) && !view.bootloader && !view.flash?.bannerWait
    ? h('section', { class: 'update-card', 'data-step': 'recovery' },
      h('h2', null, 'Update stopped'),
      h('p', { 'data-safety': 'W28' }, ...signalText(w28())),
      h('p', { role: 'alert' }, view.flash?.message === PORT_STUCK_ADVICE ? PORT_STUCK_ADVICE : BOOTLOADER_ADVICE))
    : null;
}

function connectStep({ connected, flash, state, controller, bootloader, busy }: UpdateView, supported: boolean): ComponentChild {
  if (flash?.bannerWait?.phase === 'waiting') {
    return h('section', { class: 'update-card' },
      h('p', { 'data-safety': 'W28' }, ...signalText(w28())),
      h('p', null, 'Press the Reset button on the board now (or switch the board’s power off and on, keeping USB connected).'),
      h('p', { role: 'status' }, `Run is listening for the board to start: ${flash.bannerWait.seconds} s.`),
      h('button', { onClick: () => void controller?.hub?.actions.cancel() }, 'Cancel'));
  }
  return supported && !connected && !busy && !bootloader && !flash?.restarting
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'connect' },
        h('h2', null, '1. Connect your board'),
        h(
          'p',
          null,
          'Run will identify your TinyG, save a backup here, install a GitHub release and restore your settings. It will not move the machine.',
        ),
        h(
          'ul',
          { class: 'update-list' },
          ['Chrome or Edge on a desktop computer', 'A USB cable', 'Spindle mains switched off'].map((t) => h('li', { key: t }, t)),
        ),
        h(
          'button',
          {
            class: 'primary',
            disabled: controller === null || state.connecting,
            onClick: () => void controller?.connect(),
            'data-action': 'update-connect',
          },
          state.connecting ? 'Connecting…' : 'Connect',
        ),
      )
    : null;
}

function boardStep({ connected, flash, id, hv, busy, controller, bootloader }: UpdateView): ComponentChild {
  return connected || flash
    ? h(
        'section',
        { class: 'update-card update-board', 'data-step': 'board' },
        h(
          'div',
          null,
          h('span', { class: 'kicker' }, '2. Your board and release'),
          h('h2', null, hv === null ? 'TinyG · hardware not read' : `TinyG v${hv}`),
          h(
            'p',
            null,
            `${typeof id?.fb === 'number' ? 'Firmware ' + id.fb.toFixed(2) : 'Unknown firmware'} · ${boardText(id?.id ?? flash?.boardId ?? 'identity not read')}`,
          ),
        ),
        connected || busy || bootloader
          ? h('button', { disabled: busy, onClick: () => void controller?.disconnect(), 'data-action': 'update-disconnect' }, 'Disconnect')
          : null,
      )
    : null;
}

function bootloaderStep(
  { flash, busy, controller, act, hub, bootloader }: UpdateView,
  hardware: string,
  setHardware: (value: string) => void,
): ComponentChild {
  return bootloader && flash?.bootloader && !busy
    ? h(
        'section',
        { class: 'update-card', 'data-step': 'bootloader' },
        h('h2', null, 'The board is in its bootloader.'),
        h('p', { 'data-safety': 'W28' }, ...signalText(w28())),
        flash.bootloader.startAllowed
          ? h('button', { onClick: () => act(() => controller!.hub!.actions.startFirmware()) }, 'Start firmware')
          : null,
        h(
          'label',
          null,
          'Hardware version',
          h(
            'select',
            { value: hardware, onChange: (e: Event) => setHardware((e.currentTarget as HTMLSelectElement).value) },
            h('option', { value: '' }, 'Choose the version printed on your board'),
            ...(hub?.releases.ok
              ? bootloaderHardwareVersions(hub.releases.list).map((n) => h('option', { key: n, value: String(n) }, `TinyG v${n}`))
              : []),
          ),
        ),
        h('p', null, 'Look for “TinyG v8” on the silkscreen. Check your board’s printed version.'),
        h(
          'button',
          { disabled: hardware === '', onClick: () => act(() => controller!.hub!.actions.bootloaderHardware(Number(hardware))) },
          'Confirm hardware version',
        ),
      )
    : null;
}

function releaseStep(
  view: UpdateView,
  image: ReleaseImage | null,
  selecting: boolean,
  pick: (release: FirmwareRelease) => void,
): ComponentChild {
  const { connected, bootloader, busy, done, post, state, hub, hv } = view;
  const s = state.message?.snapshot;
  const selectionBlocked = bootloader ? null : backupBlocked(s ?? null) ?? view.workRefusal;
  return (connected || bootloader) && !busy && !done && !post && !image && !state.backup
    ? h(UpdateReleaseChoices, { hub, hv, blocked: selectionBlocked, selecting, pick })
    : null;
}

export function UpdateFlow({
  controller,
  supported,
  failure,
}: {
  readonly controller: UpdateController | null;
  readonly supported: boolean;
  readonly failure: string | null;
}): ComponentChild {
  const state = controller?.state.value ?? initialUpdateState();
  const [image, setImage] = useState<ReleaseImage | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [hardware, setHardware] = useState('');
  const m = state.message;
  const s = m?.snapshot;
  const view = updateView(controller, state);
  useEffect(() => setImage(null), [s?.epoch, view.lost, view.connected, view.bootloader, view.workRefusal]);
  const { hub, done } = view;
  const pick = (release: FirmwareRelease): void => {
    if (controller?.hub === null || controller === null) return;
    if (selecting) return;
    setSelecting(true);
    controller.patch({ error: null });
    void controller.hub.actions
      .downloadRelease(release)
      .then(async (result) => {
        if (!result.ok) {
          controller.patch({ error: result.message });
          return;
        }
        if (updateView(controller, controller.state.value).workRefusal !== null) return;
        await controller.prepareChecklist();
        const current = controller.state.value.message?.snapshot;
        if (current?.epoch === s?.epoch && !current?.overlays.includes('LOST') &&
          updateView(controller, controller.state.value).workRefusal === null) setImage(result.image);
      })
      .catch((e) => controller.patch({ error: String(e) }))
      .finally(() => setSelecting(false));
  };
  useEffect(() => {
    const holder = document.getElementById('update-done-links');
    const template = document.getElementById('update-blog-link') as HTMLTemplateElement | null;
    if (done && holder && template) holder.replaceChildren(template.content.cloneNode(true));
    return () => holder?.replaceChildren();
  }, [done]);
  return h(
    'div',
    { class: 'update-flow', 'data-region': 'open-update' },
    failure || state.error ? h('p', { role: 'alert', class: 'update-error' }, failure ?? state.error) : null,
    !supported ? browserAdvice(failure) : null,
    connectStep(view, supported),
    boardStep(view),
    bootloaderStep(view, hardware, setHardware),
    releaseStep(view, image, selecting, pick),
    hub?.download ? h(DownloadCard, { download: hub.download }) : null,
    checklistStep(view, image, setImage),
    backupStep(view),
    progressStep(view),
    hub?.step.kind === 'preparing' && !state.backup ? h('p', { role: 'status' }, hub.step.what) : null,
    disconnectedRecovery(view) ?? recoveryStep(view),
    restoreStep(view),
    confirmRestore(view),
    doneStep(view),
    savedBackups(view),
  );
}
