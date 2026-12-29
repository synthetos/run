import { h, type ComponentChildren, type ComponentChild } from 'preact';
import { useDialogDismiss } from './useDialogDismiss.ts';

export function DiscardChoice({ dismiss }: { readonly dismiss: ReturnType<typeof useDialogDismiss> }): ComponentChild {
  const { asking, keepEditing, discard } = dismiss;
  return asking ? h('div', { class: 'dialog-discard', role: 'status' }, 'Discard your changes?',
    h('button', { type: 'button', 'data-action': 'dialog-keep-editing', onClick: keepEditing }, 'Keep editing'),
    h('button', { type: 'button', 'data-action': 'dialog-discard', onClick: discard }, 'Discard')) : null;
}

/** Existing Cancel/Not now paths only; never invent an exit for a machine-state blocker. */
export function DialogWrap({ onDismiss, children, setup, ...props }: {
  readonly onDismiss?: () => void;
  readonly 'data-region'?: string;
  readonly 'data-banner-host'?: string;
  readonly children?: ComponentChildren;
  readonly setup?: (el: HTMLDivElement | null) => void;
  readonly class: string;
  readonly role?: string;
  readonly 'data-dialog'?: string;
}): ComponentChild {
  const { ref } = useDialogDismiss(onDismiss ?? (() => {}));
  return h('div', { ...props, ref: (el: HTMLDivElement | null) => { ref.current = el; setup?.(el); } }, children);
}
