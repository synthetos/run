/** C41 points to XYZ without leaving a repeated Enter or Space on a control that writes. */
export function setWorkZeroFirst(doc: Document = document): void {
  const position = doc.querySelector<HTMLElement>('[data-region="position"]');
  if (!position) return;
  const xyz = () => position.querySelector<HTMLButtonElement>('.pos-status-row [data-machine-control="zero"]');
  position.tabIndex = -1;
  position.focus({ preventScroll: true });
  (xyz() ?? position).scrollIntoView({ block: 'center' });

  // Per-axis actions precede XYZ in the grid. Only this handoff skips them on forward Tab.
  const handoff = (event: KeyboardEvent) => {
    if (event.key === ' ') event.preventDefault();
    if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const button = xyz();
    if (!button || button.disabled) return;
    event.preventDefault();
    button.focus();
  };
  position.addEventListener('keydown', handoff);
  position.addEventListener('blur', () => position.removeEventListener('keydown', handoff), { once: true });
}
