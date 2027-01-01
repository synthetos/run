/** @jsxImportSource preact */
/**
 * The warning of a program stop (W17) on the job card. SAFETY §4.4 step 5 wants a hold's warning in sight for as long as
 * the spindle or the coolant may be on, and on the Job page it is said once (bench 201, O-1). So the machine strip leaves
 * its own warning (W30 with W10) out only while this one is whole inside the window: not in another view, nor on a phone
 * where the card is below the screen, nor while a dialog is open, which can cover it.
 */
import { signal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { w17 } from '@synthetos/safety';
import { signalText } from '../../../shell/signal.tsx';
import { hasVisibleDialog } from '../../viewHistory.ts';

/** True only while a program stop's own warning can be read in full. */
export const stopWarningShown = signal(false);

export function ProgramStopWarning() {
  const text = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (text.current === null || typeof IntersectionObserver === 'undefined') return;
    const { top, bottom } = text.current.getBoundingClientRect();
    // Until the observer's first answer, a frame later: otherwise the strip's warning flashes up before this one (JR-7).
    let whole = top >= 0 && bottom <= innerHeight;
    const show = () => { stopWarningShown.value = whole && !hasVisibleDialog(); };
    // 0.99: a scroll can end on a part of a pixel.
    const observer = new IntersectionObserver((seen) => { whole = (seen.at(-1)?.intersectionRatio ?? 0) >= 0.99; show(); }, { threshold: [0, 0.99] });
    const dialogs = new MutationObserver(show);
    show();
    observer.observe(text.current);
    dialogs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'aria-modal'] });
    return () => { observer.disconnect(); dialogs.disconnect(); stopWarningShown.value = false; };
  }, []);
  return <p ref={text} class="job-message" data-safety="W17" role="status">{signalText(w17())}</p>;
}
