/** @jsxImportSource preact */
/** Run's one sign that something is done: a check in a circle, drawn once, still under reduced motion (done-mark.css). */
export function DoneMark() {
  return <span class="done-mark" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="28" height="28"><circle cx="12" cy="12" r="11" /><path d="M7 12.5l3.2 3.2L17 9" /></svg>
  </span>;
}
