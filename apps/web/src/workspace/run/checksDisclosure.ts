import type { JSX } from 'preact';


/** Mouse and keyboard preview the checks. A tap uses the native summary toggle. */
export const checksDisclosure: JSX.IntrinsicElements['details'] = {
  onPointerEnter({ currentTarget: list, pointerType }) {
    if (pointerType === 'mouse') list.open = true;
  },
  onPointerLeave({ currentTarget: list, pointerType }) {
    if (pointerType === 'mouse' && !list.contains(document.activeElement)) list.open = false;
  },
  onFocusIn({ currentTarget: list }) {
    if (list.querySelector('summary')?.matches(':focus-visible')) list.open = true;
  },
  onFocusOut({ currentTarget: list, relatedTarget }) {
    if (!list.contains(relatedTarget as Node | null)) list.open = false;
  },
  onKeyDown({ currentTarget: list, key }) {
    if (key === 'Escape') {
      list.querySelector('summary')?.focus();
      list.open = false;
    }
  },
};
