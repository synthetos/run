import { PORT_STUCK_ADVICE } from '../../machine-worker/bootloaderAdvice.ts';
import { uiLevel } from '../jobWorkflow.ts';
import { showCancelled } from '../../firmware/showCancelled.ts';
import { CancelledCard } from './firmware/CancelledCard.tsx';
import { UpdateDone, alreadySeen } from './firmware/UpdateDone.tsx';
import { ReconnectCard } from './firmware/ReconnectCard.tsx';
import { VersionDiffers } from './firmware/VersionDiffers.tsx';
import type { Choices } from './firmware/OtherVersions.tsx';
import { comparisonDetails } from '../../firmware/comparisonDetails.ts';
import { ConfirmFlash } from '../../firmware/FlashViews.tsx';
/**
 * The Board view's Firmware tab (the Update panel, then the firmware image backups, custom firmware and trusted
 * builds) and its Backups tab (settings backups); until 2026-11-09 these were the Firmware and Firmware & Backups
 * tabs (SAFETY §4.8 as amended 2026-11-03 and 2026-11-09, H79-H89; WORKSPACE_FEATURES
 * "Firmware gate, update and backups").
 *
 * Every control that can lead to a flash carries `data-machine-control`
 * `flash`: disabled in the prerendered page and whenever the worker's flasher
 * switch is off (production), and it only asks the worker, which decides
 * (machine-worker/flashService.ts). The page shows the worker's own state:
 * the flash progress, the recovery countdown, the post-flash lock.
 *
 * Strings that carry a signal word come from @synthetos/safety (T-S32).
 * Everything from the board, a file name or a record renders as text.
 */
import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { bootloaderHardwareVersions } from '../../firmware/bootloaderHardware.ts';
import { boardText, c38, w45, w46 } from '@synthetos/safety';
import { signalText } from '../../shell/signal.tsx';
import { stageMissingSwitch } from '../settings/missingSwitch.ts';
import { draftStore } from '../boardFacts.ts';
import { reviewOpen } from '../settings/reviewState.ts';
import { UpdateProgress } from './firmware/UpdateProgress.tsx';
import { UpdateCard } from './firmware/UpdateCard.tsx';
import { trustOffered } from '../trustOffer.ts';
import { type FirmwareActions, type FirmwareHubView, type LiveView, type WorkspaceModel } from '../model.ts';
import { BootloaderMarkNote } from './BootloaderMarkNote.tsx';
import { FlashFailedCard, RecoveryCard } from './flashCards.tsx';

import { flashBlocked, knownBootloader, useFirmwareUpdate, type InspectorPanels, type BootloaderControls, type HardwarePicker } from './firmwareUpdate.ts';
import type { FlashView } from '../../machine-worker/flashService.ts';
import type { MotionCommand } from '../../machine-worker/rpc.ts';

const shortSha = (sha: string): string => `${sha.slice(0, 4)}…${sha.slice(-4)}`;

export { flashBlocked };

function postHeader(view: LiveView, phase: string) {
  const m = view.message;
  const warning = m?.snapshot.notices?.settingsDefaulted;
  const version = m?.snapshot.identity?.fb;
  const title = phase === 'switchCheck' ? 'Check your switches' : 'Check your settings';
  return [
    h('div', { class: 'fw-done-title' }, h('h2', null, title), h('span', { class: 'tag warn' }, 'Jobs, jog and settings locked')),
    version != null && h('p', null, version.toFixed(2) + ' is on the board.'),
    phase === 'restoreRequired' && warning && h('p', null, 'Some saved settings were reset to their defaults.',
      uiLevel.value.value === 'advanced' && h('span', { class: 'fine' }, ' ', boardText(warning.text)))
  ];
}

function PostFlash({ view, hub }: { readonly view: LiveView; readonly hub: FirmwareHubView | null }): ComponentChild {
  const m = view.message;
  const post = m?.postFlash ?? null;
  if (post === null) return null;
  if (post.phase === 'clear') return null;
  return h(
    'section',
    { class: 'fw-sheet fw-body post-flash', 'data-region': 'post-flash', 'data-post-flash': post.phase },
    postHeader(view, post.phase),
    post.phase === 'awaitingRead' ? h('p', { role: 'status' }, 'Reading every setting to compare it with your backup…') : null,
    post.phase === 'restoreRequired'
      ? h(
          'div',
          null,
          h('p', { class: 'flash-warn', role: 'alert', 'data-safety': 'W45' }, ...signalText(w45({ count: post.differences.length }))),
          h('div', { class: 'fw-diffs' }, h(
            'table',
            { class: 'diff-table' },
            h('thead', null, h('tr', null, h('th', null, 'Setting'), h('th', null, 'Your backup'), h('th', null, 'Board now'))),
            h('tbody', null, post.differences.map((d) => h('tr', { key: d.key }, h('td', null, h('code', null, d.key)), h('td', null, String(d.backup)), h('td', null, d.board === null ? 'not read' : boardText(String(d.board)))))),
          )),
          view.message?.snapshot.overlays.includes('UNKNOWN') === true
            ? h(
                'div',
                { class: 'post-flash-unknown', 'data-region': 'post-flash-unknown' },
                h('p', { class: 'fine' }, "First, check the machine. The board restarted, so Run doesn't trust its position. Check that nothing is moving and the machine is where you expect. This moves nothing."),
                h('button', { type: 'button', class: 'small', 'data-machine-control': 'verify', 'data-action': 'post-flash-verify', onClick: () => void MOTION.current?.({ op: 'positionVerify' }) }, 'I’ve checked the machine'),
              )
            : null,
          h(RestoreButton, { view }),
        )
      : null,
    post.phase === 'switchCheck' ? h(SwitchCheck, { view, hub }) : null,
    uiLevel.value.value === 'advanced' ? comparisonDetails(post) : post.restoreNotes?.map(note => h('p', { key: note }, note)),
  );
}

function RestoreButton({ view }: { readonly view: LiveView }): ComponentChild {
  const [msg, setMsg] = useState<string | null>(null);
  return h('div', null,
    h(
      'button',
      {
        type: 'button',
        class: 'primary wide',
        'data-machine-control': 'settings-write',
        'data-action': 'restore-after-flash',
        disabled: view.message?.snapshot.overlays.includes('UNKNOWN') === true || view.apply.kind === 'backingUp' || view.apply.kind === 'writing',
        // The staged values open in the review panel (Board settings spec §5.2), where Apply asks C5.
        onClick: () => void FIRMWARE_ACTIONS.current?.restore().then((m) => { setMsg(m); reviewOpen.value = m === null; }),
      },
      view.apply.kind === 'writing' ? 'Restoring…' : 'Restore my settings',
    ),
    h('p', { class: 'fine' }, 'Your values open for review. Apply writes them one at a time and reads each back.'),
    msg === null ? null : h('p', { class: 'backup-progress danger', role: 'alert' }, msg),
  );
}

function missingButton(view: LiveView, key?: string): ComponentChild {
  const s = view.message?.snapshot;
  if (!s || !key || view.message?.observer) return null;
  return h('button', { type: 'button', class: 'small quiet', 'data-action': 'not-fitted',
    'data-machine-control': 'settings-write', disabled: Object.keys(draftStore.value.value).length > 0,
    onClick: () => stageMissingSwitch(key, s) }, 'Not fitted');
}

function SwitchCheck({ view, hub }: { readonly view: LiveView; readonly hub: FirmwareHubView | null }): ComponentChild {
  const post = view.message?.postFlash;
  const [msg, setMsg] = useState<string | null>(null);
  if (post === null || post === undefined) return null;
  const done = post.inputs.every((i) => i.seenOpen && i.seenClosed);
  return h(
    'div',
    { 'data-region': 'switch-check' },
    h('p', { class: 'flash-warn', role: 'alert', 'data-safety': 'W46' }, ...signalText(w46())),
    post.inputs.length === 0 ? h('p', { class: 'fine' }, 'No limit switches are configured on this board, so there is nothing to press. Confirm to finish.') : null,
    h(
      'ul',
      { class: 'switch-list' },
      post.inputs.map((i) => h('li', { key: i.input, class: i.seenOpen && i.seenClosed ? 'ok' : 'locked', 'data-switch-input': String(i.input), 'data-seen': i.seenOpen && i.seenClosed ? 'both' : i.seenClosed ? 'closed' : i.seenOpen ? 'open' : 'none' }, `${i.label}: ${i.seenOpen && i.seenClosed ? 'seen pressed and released' : i.seenClosed ? 'pressed, now release it' : 'press it'}`, missingButton(view, i.disableKey))),
    ),
    h(
      'div',
      { class: 'row-actions' },
      hub?.pollingSwitches === true
        ? h('span', { class: 'tag live' }, 'Watching the switches')
        : h('button', { type: 'button', class: 'small', 'data-action': 'switch-test-start', onClick: () => FIRMWARE_ACTIONS.current?.startSwitchCheck() }, 'Start the switch test'),
      h('button', { type: 'button', class: 'primary small', 'data-machine-control': 'flash', 'data-action': 'switch-test-done', disabled: !done, onClick: () => void FIRMWARE_ACTIONS.current?.finishSwitchCheck().then(setMsg) }, 'All switches checked'),
    ),
    msg === null ? null : h('p', { class: 'backup-progress danger', role: 'alert' }, msg),
  );
}

/** The firmware actions of the page, set by the views (preact hooks cannot reach the model inside PostFlash's children). */
const FIRMWARE_ACTIONS: { current: FirmwareActions | null } = { current: null };
/** The page's motion action (positionVerify after the board restarted), set by the views like FIRMWARE_ACTIONS. */
const MOTION: { current: ((command: MotionCommand) => Promise<string | null>) | null } = { current: null };

function TrustOffer({ view, hub }: { readonly view: LiveView; readonly hub: FirmwareHubView }): ComponentChild {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const installed = hub.installed;
  const id = view.message?.snapshot.identity?.id;
  if (!trustOffered(view, hub) || installed === null || typeof id !== 'string') return null;
  return h(
    'section',
    { class: 'insp', 'data-region': 'trust-offer' },
    h('header', null, h('h2', null, 'Custom firmware'), h('span', { class: 'tag warn' }, 'Read only')),
    h('p', null, `This board runs ${boardText(installed.name)}, unsigned custom firmware. It stays read-only unless you trust this exact build on this board.`),
    open
      ? h(
          'div',
          { class: 'flash-confirm' },
          h('p', { 'data-safety': 'C38' }, c38({ name: boardText(installed.name), sha256Short: shortSha(installed.sha256), boardId: boardText(id) })),
          h(
            'div',
            { class: 'row-actions' },
            h('button', { type: 'button', class: 'small', 'data-action': 'trust-cancel', onClick: () => setOpen(false) }, 'Cancel'),
            h('button', { type: 'button', class: 'primary small', 'data-machine-control': 'flash', 'data-action': 'trust-confirm', onClick: () => void FIRMWARE_ACTIONS.current?.trust(id).then((m) => (m === null ? setOpen(false) : setMsg(m))) }, 'Trust this build on this board'),
          ),
        )
      : h('button', { type: 'button', class: 'wide', 'data-machine-control': 'flash', 'data-action': 'trust-open', onClick: () => setOpen(true) }, 'Trust this build on this board…'),
    msg === null ? null : h('p', { class: 'backup-progress danger', role: 'alert' }, msg),
  );
}

function hardwarePicker({ hardwareChoice, setHardwareChoice, hub, confirm }: HardwarePicker, enabled: boolean): ComponentChild {
  const versions = hub?.releases.ok ? bootloaderHardwareVersions(hub.releases.list) : [];
  const valid = enabled && hardwareChoice !== '' && versions.includes(Number(hardwareChoice));
  return h('div', null,
    h('div', { class: 'fw-body' },
      h('h2', null, 'Which board is it?'),
      h('p', null, "Look for “TinyG v8” printed on the board. Run can't read it in the bootloader."),
      h('select', { 'aria-label': 'Hardware version printed on the board', value: hardwareChoice,
        onChange: (event: Event) => setHardwareChoice((event.currentTarget as HTMLSelectElement).value) },
      h('option', { value: '' }, 'Choose the printed version…'),
      versions.map(hv => h('option', { key: hv, value: String(hv) }, 'TinyG v' + hv)))),
    h('div', { class: 'fw-foot' },
      h('button', { type: 'button', class: 'primary', disabled: !valid, onClick: confirm }, 'Confirm and install')));
}

function bootloaderPanel({ flash, flasher, startFirmware, setChooseHardware }: BootloaderControls, hardware: HardwarePicker): ComponentChild {
  if (!flash?.bootloader || flash.recoveryOffered) return null;
  const stuck = flash.message === PORT_STUCK_ADVICE;
  return h('section', { class: 'fw-sheet', 'data-region': 'bootloader-found' },
    !stuck && hardware.chooseHardware ? hardwarePicker(hardware, flasher) : [
      h('div', { class: 'fw-body' },
        h('h2', null, 'Your board is in its bootloader'),
        !stuck && flash.bootloader.startAllowed && h('p', null, 'Start its firmware, or install firmware on it.'),
        flash.message && flash.message !== 'The board is in its bootloader.' && h('p', { role: 'alert' }, flash.message)),
      !stuck && h('div', { class: 'fw-foot' },
        flash.bootloader.startAllowed && h('button', { type: 'button', class: 'primary', 'data-action': 'start-firmware', onClick: startFirmware }, 'Start firmware'),
        h('button', { type: 'button', 'data-action': 'bootloader-update', disabled: !flasher, onClick: () => setChooseHardware(true) }, 'Install firmware'))]);
}

function recoveryCard(flash: FlashView | null, actions: WorkspaceModel['actions']['value']): ComponentChild {
  if (flash && showCancelled(flash)) return h(CancelledCard, { flash, connect: actions?.connect });
  return flash !== null && (flash.phase === 'recovery' || (flash.phase === 'failed' && flash.recoveryOffered)) ? h(RecoveryCard, { flash, actions }) : null;
}

function failedCard(flash: FlashView | null, actions: WorkspaceModel['actions']['value']): ComponentChild {
  return flash !== null && !showCancelled(flash) && flash.phase === 'failed' && !flash.recoveryOffered && flash.bootloader === undefined
    ? h(FlashFailedCard, { flash, actions })
    : null;
}

function downloadLine(download: NonNullable<InspectorPanels['download']>, retry: InspectorPanels['retry']) {
  const words = { fetching: 'Downloading', checking: 'Checking the SHA-256', ready: 'Downloaded and checked', failed: 'Not downloaded' };
  const total = download.total === null ? '' : ' of ' + Math.round(download.total / 1024) + ' KB';
  return h('div', { class: 'fw-download', role: 'status', 'data-region': 'firmware-download', 'data-download-phase': download.phase },
    words[download.phase], download.phase !== 'failed' && ' · ' + Math.round(download.received / 1024) + ' KB' + total,
    retry && h('button', { type: 'button', class: 'small', 'data-machine-control': 'flash', onClick: retry }, 'Try again'));
}

function updateInspector(panels: InspectorPanels, releases: Choices, view: LiveView | null, actions: WorkspaceModel['actions']['value']): ComponentChild {
  const { progress, bootloader, hardware, plan, download, hub } = panels;


  const { flash } = progress;
  return h(
    'div',
    { class: 'fw-stack' },
    download !== null && plan.target === null && !flash ? downloadLine(download, panels.retry) : null,
    flash && progress.running && h(UpdateProgress, { flash, cancel: progress.cancel, advanced: progress.advanced, file: progress.file }),
    bootloaderPanel(bootloader, hardware),
    recoveryCard(flash, actions),
    failedCard(flash, actions),
    resultCard(panels, releases, view, actions),
    view !== null ? h(PostFlash, { view, hub }) : null,
    view !== null && hub !== null ? h(TrustOffer, { view, hub }) : null,
  );
}

function pastResult(flash: FlashView, view: LiveView | null) {
  const s = view?.message?.snapshot;
  return alreadySeen(flash.id) || (flash.checkedEpoch !== undefined &&
    (!s || s.epoch !== flash.checkedEpoch || s.overlays.includes('LOST') || s.base === 'NOT_CONNECTED'));
}

function reconnectCard(flash: FlashView, panels: InspectorPanels, view: LiveView | null, actions: WorkspaceModel['actions']['value']) {
  const { advanced } = panels.progress;
  const fw = actions?.firmware;
  return h(ReconnectCard, { flash, advanced,
    reconnect: view?.message?.snapshot.overlays?.includes('LOST') ? actions?.reconnectLost : fw ? () => void fw.reconnect().then(panels.feedback.setMsg) : undefined });
}

function resultCard(panels: InspectorPanels, releases: Choices, view: LiveView | null, actions: WorkspaceModel['actions']['value']) {
  const { flash, advanced } = panels.progress;
  if (flash?.phase !== 'done' || pastResult(flash, view)) return null;
  if (!flash.versionCheck) return reconnectCard(flash, panels, view, actions);
  if (!flash.versionCheck.ok) return h(VersionDiffers, { flash, releases });
  const post = view?.message?.postFlash ?? null;
  const defaulted = view?.message?.snapshot.notices?.settingsDefaulted !== undefined;
  return h(UpdateDone, { flash, advanced, post, hub: panels.hub, defaulted });
}

function notices({ hub, mark, feedback }: InspectorPanels) {
  const step = hub?.step;
  const msg = step?.kind === 'failed' && step.source === 'begin' ? step.message : feedback.msg;
  return [
    msg === null ? null : h('p', { class: 'backup-progress danger', role: 'alert', 'data-flash-message': 'true' }, msg),
    !showCancelled(mark) && h(BootloaderMarkNote, { flash: mark }),
  ];
}

export function FirmwareTab({ model, view: viewProp }: { readonly model?: WorkspaceModel | null; readonly view?: LiveView | null }): ComponentChild {
  const view = model?.live.value ?? viewProp ?? null;
  const actions = model?.actions.value ?? null;
  FIRMWARE_ACTIONS.current = actions?.firmware ?? null;
  MOTION.current = actions?.motion ?? null;
  const { confirmation, board, releases, inspector } = useFirmwareUpdate(view, actions);
  const { target, setTarget, start } = confirmation;
  // C6 takes the Update part's whole area while it is open, the releases and the side column set aside, so every
  // warning, box and button fits without scrolling (owner 167).
  if (view !== null && target !== null) return h(ConfirmFlash, { view, target, wide: true, onCancel: () => setTarget(null), onConfirm: start });
  return h(
    'div',
    { class: 'fw-column' },
    notices(inspector),
    showChoices(view, inspector) && h(UpdateCard, { board, releases, actions, view }),
    updateInspector(inspector, releases, view, actions),
  );
}

function showChoices(view: LiveView | null, panels: InspectorPanels) {
  const phase = view?.message?.postFlash?.phase;
  const flash = panels.progress.flash;
  if (flash?.message === PORT_STUCK_ADVICE) return false;
  const offer = !flash || (flash.phase === 'done' && pastResult(flash, view)) || (knownBootloader(flash) && !flash.recoveryOffered);
  return (!phase || phase === 'clear') && offer && !panels.hardware.chooseHardware;
}
