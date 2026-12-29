/**
 * Connect on a board marked after a failed update (machine-worker/bannerWait.ts): the worker listens for the board's
 * banner and the person presses Reset meanwhile. The dialog says what to do, with the worker's countdown; when the
 * wait runs out, Try again starts another wait on the same port (the worker's `reconnect`, no port choice).
 */
import { signal } from '@preact/signals';
import { Fragment, h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import type { BannerWaitView } from '../../../machine-worker/bannerWait.ts';
import type { FlashView } from '../../../machine-worker/flashService.ts';
import type { LiveActions } from '../../model.ts';
import { belowStrip } from '../../ui.ts';
import { DialogWrap } from '../../dialogs/DialogWrap.tsx';
import { w28 } from '@synthetos/safety';
import { signalText } from '../../../shell/signal.tsx';

/** The flash view whose expired wait the person closed: hidden until the next Connect (a new view id). */
const closedFor = signal<number | null>(null);

/** The wait to show for this flash view, or null. */
export function shownBannerWait(flash: FlashView | null | undefined): BannerWaitView | null {
  const wait = flash?.bannerWait ?? null;
  return wait === null || flash?.id === closedFor.value ? null : wait;
}

function Waiting({ seconds, actions }: { readonly seconds: number; readonly actions: LiveActions | null }): ComponentChild {
  return h(Fragment, null,
    // A Reset puts the board in xboot's window, where the outputs float, and a slow first boot may load factory
    // polarity: W28 comes before the instruction (safety review 2026-11-20).
    h('p', { class: 'flash-danger', 'data-safety': 'W28' }, ...signalText(w28())),
    h('p', { class: 'banner-wait-do' }, 'Press the Reset button on the board now (or switch the board’s power off and on, keeping USB connected).'),
    h('p', { class: 'banner-wait-count', role: 'status', 'data-banner-wait-seconds': String(seconds) }, `Run is listening for the board to start: ${seconds} s.`),
    h('p', { class: 'fine' }, 'Since the last update, the board may still be in its bootloader. Run connects only after it hears the board start.'),
    // Ends the wait now: the port and the machine lock are released; the mark stays.
    h('div', { class: 'row-actions banner-wait-actions' },
      h('button', { type: 'button', class: 'button', 'data-action': 'banner-cancel', disabled: actions?.firmware === undefined, onClick: () => void actions?.firmware?.cancel() }, 'Cancel')));
}

function Expired({ flashId, actions }: { readonly flashId: number; readonly actions: LiveActions | null }): ComponentChild {
  const [msg, setMsg] = useState<string | null>(null);
  const retry = (): void => {
    setMsg(null);
    actions?.cancel();
    void actions?.firmware?.reconnect().then(setMsg);
  };
  const close = (): void => {
    closedFor.value = flashId;
    actions?.cancel();
  };
  return h(Fragment, null,
    h('p', null, 'Run did not hear the board start. It still treats the board as possibly in its bootloader.'),
    h('p', null, 'Press Try again, then press Reset on the board while Run listens. If it never starts, use Recovery in Board → Firmware.'),
    msg === null ? null : h('p', { class: 'danger', role: 'alert' }, msg),
    h('div', { class: 'row-actions banner-wait-actions' },
      h('button', { type: 'button', class: 'button', 'data-action': 'banner-close', onClick: close }, 'Close'),
      h('button', { type: 'button', class: 'button primary', 'data-action': 'banner-retry', disabled: actions?.firmware === undefined, onClick: retry }, 'Try again')));
}

interface DialogProps {
  readonly flash: FlashView | null | undefined;
  readonly actions: LiveActions | null;
  /** The machine strip's Connect, or the setup wizard's Connect card (the wizard places its hosted dialogs). */
  readonly where: 'strip' | 'card';
}

/** The modal while Connect listens for a marked board's banner, or after the wait ran out. */
export function BannerWaitDialog({ flash, actions, where }: DialogProps): ComponentChild {
  const wait = shownBannerWait(flash);
  if (wait === null || flash === null || flash === undefined) return null;
  const waiting = wait.phase === 'waiting';
  const title = `banner-wait-title-${where}`;
  return h(DialogWrap, { class: 'dialog-wrap confirm-modal', role: 'presentation', setup: belowStrip, 'data-banner-host': where },
    h('div', { class: 'dialog banner-wait', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': title, 'data-region': 'banner-wait', 'data-banner-wait': wait.phase },
      h('div', { class: 'dialog-head' }, h('h2', { id: title }, waiting ? 'Press Reset on the board' : 'The board did not start')),
      waiting ? h(Waiting, { seconds: wait.seconds, actions }) : h(Expired, { flashId: flash.id, actions })));
}
