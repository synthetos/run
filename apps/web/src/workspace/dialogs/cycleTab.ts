export function tabStops(card: HTMLElement): HTMLElement[] {
  return [...card.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0);
}

/** Keep Tab inside the active card. Leave Escape and every other shortcut alone. */
export function cycleTab(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || event.defaultPrevented || !(event.currentTarget instanceof HTMLElement)) return;
  const card = event.currentTarget;
  const controls = tabStops(card);
  const first = controls[0], last = controls.at(-1);
  if (!first || !last) return;
  const atEdge = event.target === (event.shiftKey ? first : last);
  if (!atEdge && !(event.shiftKey && !controls.some(el => el === event.target))) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}
