import { hasVisibleDialog } from './viewHistory.ts';

/** Cancel browser file navigation even outside the active pane. Project media
 * still receives the event. Only Job forwards one file to its normal picker. */
export function guardFileDrops(view: string, stopsOnly: boolean): () => void {
  function guard(event: DragEvent) {
    const transfer = event.dataTransfer;
    if (!transfer?.types.includes('Files')) return;
    event.preventDefault();
    if (view !== 'job' || stopsOnly || event.type !== 'drop' || transfer.files.length !== 1) return;
    const picker = document.querySelector<HTMLInputElement>('[data-screen="job"]:not([hidden]) [data-job-panel="file"] input[data-preview="file"]');
    if (!picker || picker.matches(':disabled') || picker.closest('[inert]') || hasVisibleDialog()) return;
    picker.files = transfer.files;
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  }
  document.addEventListener('dragover', guard, true);
  document.addEventListener('drop', guard, true);
  return () => {
    document.removeEventListener('dragover', guard, true);
    document.removeEventListener('drop', guard, true);
  };
}
