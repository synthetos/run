import { jogKey, type JogController } from '../../motion.ts';

/** Capture across the document, including contacts outside the pad and on disabled controls.
 * A second contact ends the gesture. It cannot become a new first contact by lifting the other one. */
export function jogContacts(controller: JogController) {
  const modified = (e: KeyboardEvent) => e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
  const pointers = new Set<number>();
  const keys = new Set<string>();
  let blocked = false;
  const count = () => pointers.size + keys.size;
  const stop = () => {
    blocked = count() > 0;
    controller.release();
  };
  const down = () => {
    if (count() > 1 || controller.holding) stop();
  };
  const pointerEnd = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    stop();
  };
  const blur = () => {
    keys.clear();
    pointers.clear();
    stop();
  };
  function listen() {
    const abort = new AbortController();
    const capture = { capture: true, signal: abort.signal };
    window.addEventListener('pointerdown', e => {
      pointers.add(e.pointerId);
      down();
    }, capture);
    window.addEventListener('contextmenu', blur, capture);
    window.addEventListener('pointerup', pointerEnd, capture);
    window.addEventListener('pointercancel', pointerEnd, capture);
    // A mouse chord changes buttons without a second pointerdown.
    // Chromium may coalesce the intermediate pointermoves of a fast button chord.
    window.addEventListener('mousedown', e => {
      if (e.button !== 0 || e.buttons !== 1) stop();
    }, capture);
    window.addEventListener('mouseup', () => stop(), capture);
    window.addEventListener('pointermove', e => {
      if (pointers.has(e.pointerId) && e.buttons !== 1) stop();
    }, capture);
    window.addEventListener('keydown', e => {
      // macOS can swallow the arrow's keyup while Command is held.
      if (modified(e)) {
        keys.clear();
        stop();
        return;
      }
      if (e.repeat || jogKey(e.key) === null) return;
      keys.add(e.key);
      down();
    }, capture);
    window.addEventListener('keyup', e => {
      if (keys.delete(e.key)) stop();
    }, capture);
    window.addEventListener('blur', blur, { signal: abort.signal });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') blur();
    }, capture);
    return () => { abort.abort(); blur(); };
  }
  return {
    listen,
    pointer: (e: PointerEvent) => !blocked && !e.ctrlKey && e.isPrimary && e.button === 0 && e.buttons === 1 && pointers.has(e.pointerId),
    key: (e: KeyboardEvent) => !modified(e) && !blocked && keys.has(e.key),
  };
}
