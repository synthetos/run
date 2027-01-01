/** Where C41 sends you: to XYZ zero, or first to the work coordinate system the file cuts in. Neither writes anything. */
import { visitOffsets } from '../boardNavigation.ts';

export function setWorkZeroFirst(doc: Document = document): void {
  const position = doc.querySelector<HTMLElement>('[data-region="position"]');
  // Per-axis actions precede XYZ in the grid. Only this handoff skips them on forward Tab.
  if (position) handOver(position, () => position.querySelector('.pos-status-row [data-machine-control="zero"]'));
}

/** Opens Offsets, in Simple too, with `system` next on Tab. */
export function selectSystemFirst(system: string, doc: Document = document): void {
  visitOffsets.value = true;
  requestAnimationFrame(() => {
    const systems = doc.querySelector<HTMLElement>('.sec-zero .wcs-seg');
    const button = [...systems?.querySelectorAll('button') ?? []].find((b) => b.textContent === system);
    if (!systems || !button) return;
    handOver(systems, () => button);
    outline(systems, button);
  });
}

/** Shows which button is meant, after a mouse press too, until it is selected (position.css) or you go elsewhere. */
function outline(region: HTMLElement, button: HTMLButtonElement): void {
  const doc = region.ownerDocument;
  const over = new AbortController();
  button.dataset['next'] = '';
  const elsewhere = ({ target }: Event) => {
    if (target === region || target === button) return;
    delete button.dataset['next'];
    over.abort();
  };
  for (const type of ['focusin', 'pointerdown']) doc.addEventListener(type, elsewhere, { capture: true, signal: over.signal });
}

/** Points to `next` without leaving a repeated Enter or Space on a control that writes. */
function handOver(region: HTMLElement, next: () => HTMLButtonElement | null): void {
  region.tabIndex = -1;
  region.focus({ preventScroll: true });
  (next() ?? region).scrollIntoView({ block: 'center' });

  const handoff = (event: KeyboardEvent) => {
    if (event.key === ' ') event.preventDefault();
    if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    const button = next();
    if (!button || button.disabled) return;
    event.preventDefault();
    button.focus();
  };
  region.addEventListener('keydown', handoff);
  region.addEventListener('blur', () => region.removeEventListener('keydown', handoff), { once: true });
}
