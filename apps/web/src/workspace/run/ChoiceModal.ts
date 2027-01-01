import { DialogWrap } from '../dialogs/DialogWrap.tsx';
/**
 * A blocker as a modal (owner, 2026-11-09): a plain title, one or two short sentences, and the buttons that fix it.
 * Centred below the machine strip like every confirmation (OD-16), never over W1, the strip or Pause and Stop job.
 */
import { h, type ComponentChild } from 'preact';
import { pressGuard, type GuardTick } from '../pressGuard.ts';
import { belowStrip, focusOnMount } from '../ui.ts';

export interface Choice {
  readonly id: string;
  readonly label: string;
  readonly primary?: boolean;
  /** A machine control's class (data-machine-control), for a choice that acts on the machine. */
  readonly machine?: string;
  readonly disabled?: boolean;
  /** Takes no press that began before it stood there for a moment (pressGuard.ts). Not for the focused choice. */
  readonly guarded?: boolean;
  /** For a guarded choice that waits for a tick in the same dialog. */
  readonly tick?: GuardTick;
  readonly onClick: () => void;
}

interface ChoiceModalProps {
  readonly onDismiss?: () => void;
  readonly title: string;
  readonly body: string;
  readonly choices: readonly Choice[];
  readonly safety?: string;
  readonly details?: ComponentChild;
  /** Stands between the details and the buttons. */
  readonly more?: ComponentChild;
  readonly region?: string;
  /** Cancel has the focus wherever it stands, so Enter never starts anything. Otherwise the last choice has it. */
  readonly focusCancel?: boolean;
}

const leaves = (c: Choice): boolean => c.label === 'Cancel' || c.label === 'Not now';

function choiceButton(c: Choice, focused: boolean): ComponentChild {
  return h('button', { type: 'button', key: c.id, class: c.primary === true ? 'small primary' : 'small', 'data-action': c.id, ...(c.machine === undefined ? {} : { 'data-machine-control': c.machine }), ...(focused ? { ref: focusOnMount } : {}), ...(c.disabled === true ? { disabled: true } : {}), ...(c.guarded === true ? pressGuard(c.disabled !== true, c.onClick, { tick: c.tick }) : { onClick: c.onClick }) }, c.label);
}

export function ChoiceModal({ title, body, choices, safety, details, more, region, onDismiss, focusCancel = false }: ChoiceModalProps): ComponentChild {
  const focused = (focusCancel ? choices.find(leaves) : undefined) ?? choices.at(-1);
  const dialog = h(
      'div',
      { class: 'dialog motion-confirm choice-modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title, ...(safety === undefined ? {} : { 'data-safety': safety }), ...(region === undefined ? {} : { 'data-region': region }) },
      h('h2', { class: 'choice-title' }, title),
      h('p', null, body),
      details ?? null,
      more ?? null,
      h('div', { class: 'motion-confirm-actions' }, choices.map(c => choiceButton(c, c === focused))),
  );
  // Blockers without an explicit Cancel/Not now must retain their original mandatory choices.
  const cancellable = choices.some(leaves);
  return onDismiss === undefined || !cancellable
    ? h(DialogWrap, { class: 'dialog-wrap confirm-modal', role: 'presentation', setup: belowStrip }, dialog)
    : h(DialogWrap, { class: 'dialog-wrap confirm-modal', role: 'presentation', setup: belowStrip, onDismiss }, dialog);
}

/** "Details": the registered texts behind a short one, one click away. */
export function Details({ texts }: { readonly texts: readonly { readonly safety?: string; readonly text: string }[] }): ComponentChild {
  if (texts.length === 0) return null;
  return h('details', { class: 'choice-details', 'data-details': '' }, h('summary', null, 'Details'), texts.map((t, i) => h('p', { key: String(i), class: 'fine', ...(t.safety === undefined ? {} : { 'data-full': t.safety }) }, t.text)));
}
