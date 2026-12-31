/**
 * The open page's view: firmware and its required restore only. One card at a time, the newest state on top, built
 * from Board → Firmware's own cards where the tab has one; the recovery, bootloader, restore and switch check cards
 * keep this page's words.
 */
import { h, type ComponentChild } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { type FirmwareRelease } from '@synthetos/protocol';
import { w28 } from '@synthetos/safety';
import { signalText } from '../shell/signal.tsx';
import { updateView, type UpdateView } from './updateView.ts';
import { restoreStep, confirmRestore, doneStep } from './RestoreSteps.ts';
import { savedBackups } from './SavedFold.ts';
import { bannerStep, cancelledStep, checklistStep, disconnectedRecovery, lostStep, progressStep, recoveryStep } from './FlashSteps.ts';
import { browserAdvice, startCard } from './StartCard.ts';
import { releaseCard, type Picks } from './ReleaseCard.ts';
import { bootloaderHardwareVersions } from '../firmware/bootloaderHardware.ts';
import type { ReleaseImage } from '../workspace/model.ts';
import { initialUpdateState, type UpdateController } from './controller.ts';

function bootloaderStep(
  { flash, busy, controller, act, hub, bootloader }: UpdateView,
  hardware: string,
  setHardware: (value: string) => void,
): ComponentChild {
  return bootloader && flash?.bootloader && !busy
    ? h('section', { class: 'fw-sheet fw-body update-bootloader', 'data-step': 'bootloader' },
      h('h2', null, 'The board is in its bootloader.'),
      h('p', { 'data-safety': 'W28' }, ...signalText(w28())),
      flash.bootloader.startAllowed
        ? h('button', { type: 'button', onClick: () => act(() => controller!.hub!.actions.startFirmware()) }, 'Start firmware')
        : null,
      h('label', null, 'Hardware version',
        h('select', { value: hardware, onChange: (e: Event) => setHardware((e.currentTarget as HTMLSelectElement).value) },
          h('option', { value: '' }, 'Choose the version printed on your board'),
          ...(hub?.releases.ok ? bootloaderHardwareVersions(hub.releases.list).map((n) => h('option', { key: n, value: String(n) }, `TinyG v${n}`)) : []))),
      h('p', null, 'Look for “TinyG v8” on the silkscreen. Check your board’s printed version.'),
      h('button', { type: 'button', disabled: hardware === '', onClick: () => act(() => controller!.hub!.actions.bootloaderHardware(Number(hardware))) },
        'Confirm hardware version'))
    : null;
}

function preparingStep({ hub, busy }: UpdateView): ComponentChild {
  return hub?.step.kind === 'preparing' && !busy
    ? h('section', { class: 'fw-sheet', 'data-step': 'preparing' }, h('div', { class: 'fw-body' }, h('p', { role: 'status' }, hub.step.what)))
    : null;
}

/** Fetch and check the image (or check a local copy), take the complete backup, then open the checklist. */
function usePicks(controller: UpdateController | null, setImage: (image: ReleaseImage) => void): Picks {
  const [selecting, setSelecting] = useState(false);
  const run = (fetch: (hub: NonNullable<UpdateController['hub']>) => ReturnType<NonNullable<UpdateController['hub']>['actions']['downloadRelease']>): void => {
    if (controller === null || controller.hub === null || selecting) return;
    const hub = controller.hub;
    const epoch = controller.state.value.message?.snapshot.epoch;
    setSelecting(true);
    controller.patch({ error: null });
    void fetch(hub).then(async (result) => {
      if (!result.ok) { controller.patch({ error: result.message }); return; }
      if (updateView(controller, controller.state.value).workRefusal !== null) return;
      await controller.prepareChecklist();
      const current = controller.state.value.message?.snapshot;
      if (current?.epoch === epoch && !current?.overlays.includes('LOST') &&
        updateView(controller, controller.state.value).workRefusal === null) setImage(result.image);
    }).catch((e) => controller.patch({ error: e instanceof Error ? e.message : String(e) })).finally(() => setSelecting(false));
  };
  return {
    selecting,
    pick: (release: FirmwareRelease) => run(hub => hub.actions.downloadRelease(release)),
    pickLocal: (release: FirmwareRelease, text: string) => run(hub => hub.actions.checkLocalCopy(release, text)),
    rejectLocal: (message?: string) => controller?.patch({ error: message ?? "Run can't match this to a release, so it can't be put back." }),
  };
}

/** The blog link sits under the done card. Its address stays in the page's markup (a template), not in code. */
function useBlogLink(done: boolean): void {
  useEffect(() => {
    const holder = document.getElementById('update-done-links');
    const template = document.getElementById('update-blog-link') as HTMLTemplateElement | null;
    if (done && holder && template) holder.replaceChildren(template.content.cloneNode(true));
    return () => holder?.replaceChildren();
  }, [done]);
}

interface Moment {
  readonly view: UpdateView;
  readonly picks: Picks;
  readonly image: ReleaseImage | null;
  readonly setImage: (image: null) => void;
  readonly bootloader: ComponentChild;
  readonly stopped: ComponentChild;
}
/** The card for this moment, and whether the saved backups fold belongs under it. */
interface Shown { readonly card: ComponentChild; readonly saved: boolean }
const show = (card: ComponentChild, saved = false): Shown | null => (card ? { card, saved } : null);

/** The board waits or stopped: the banner wait, the bootloader, a stopped or a cancelled update. */
function stoppedCards({ view, picks, bootloader, stopped }: Moment): Shown | null {
  const banner = bannerStep(view);
  if (banner) return show(banner);
  // A board in its bootloader: what stopped (with Try the update again when offered), then what can be done now.
  if (bootloader) return show([stopped, bootloader, view.flash?.board?.hv != null ? releaseCard(view, picks) : null]);
  if (stopped && !view.connected) return show(stopped, true);
  return show(cancelledStep(view), true);
}

/** Work under way or owed: the update, its preparation, the settings check, then Done. */
function workCards({ view }: Moment): Shown | null {
  if (view.busy) return { card: progressStep(view), saved: false };
  const preparing = preparingStep(view);
  if (preparing) return show(preparing);
  if (view.post && view.post.phase !== 'clear') return show(restoreStep(view));
  const done = doneStep(view);
  return done ? show([done, savedBackups(view), h('div', { id: 'update-done-links', class: 'update-links' })]) : null;
}

/** Nothing running: the checklist for the chosen release, the release card, or Connect. */
function idleCards({ view, picks, image, setImage, stopped }: Moment): Shown {
  const checklist = checklistStep(view, image, setImage);
  if (checklist) return { card: checklist, saved: false };
  const lost = lostStep(view);
  if (lost) return { card: [stopped, lost], saved: true };
  if (view.connected) return { card: [stopped, releaseCard(view, picks)], saved: true };
  return { card: view.flash?.restarting ? null : startCard(view), saved: false };
}

/** One card at a time, the newest state first. */
function mainCard(moment: Moment): Shown {
  return stoppedCards(moment) ?? workCards(moment) ?? idleCards(moment);
}

export function UpdateFlow({ controller, supported, failure }: {
  readonly controller: UpdateController | null;
  readonly supported: boolean;
  readonly failure: string | null;
}): ComponentChild {
  const state = controller?.state.value ?? initialUpdateState();
  const [image, setImage] = useState<ReleaseImage | null>(null);
  const [hardware, setHardware] = useState('');
  const view = updateView(controller, state);
  const s = state.message?.snapshot;
  useEffect(() => setImage(null), [s?.epoch, view.lost, view.connected, view.bootloader, view.workRefusal]);
  const picks = usePicks(controller, setImage);
  useBlogLink(view.done);
  const { card, saved } = supported
    ? mainCard({ view, picks, image, setImage, bootloader: bootloaderStep(view, hardware, setHardware), stopped: disconnectedRecovery(view) ?? recoveryStep(view) })
    : { card: browserAdvice(failure), saved: false };
  return h('div', { class: 'update-flow', 'data-region': 'open-update' },
    failure || state.error ? h('p', { role: 'alert', class: 'update-error' }, failure ?? state.error) : null,
    card,
    saved ? savedBackups(view) : null,
    // The restore confirmation is a dialog over whatever card is shown; it confirms only in restoreRequired.
    confirmRestore(view));
}
