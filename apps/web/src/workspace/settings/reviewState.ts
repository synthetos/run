/** Whether the review panel and its C5 confirmation are open (Board settings spec §5.2). Window state only. */
import type { RevertPlan } from '../../live/settingsRevert.ts';
import { signal } from '@preact/signals';

export const reviewOpen = signal(false);
export const confirming = signal<boolean | { plan: RevertPlan; stage: 'review' | 'confirm' }>(false);

let opening = false;

/** A press opens the drawer. */
export function openReview(): void {
  opening = !reviewOpen.peek();
  reviewOpen.value = true;
}

/** The drawer's ref: it takes the focus when a press opened it, not when the page comes back to it. */
export function focusOpened(el: HTMLElement | null): void {
  if (opening) el?.focus();
  opening = false;
}
