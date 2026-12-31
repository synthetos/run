/**
 * Is a press under way on this page? An open dialog refuses every click outside it (containFocus.ts), so one that
 * opens by itself between the press and the release takes that click away. Such a dialog waits for the release.
 */
import { signal, type ReadonlySignal } from '@preact/signals';

/** The click comes after the release: at once for a mouse, a moment later for a finger. */
export const CLICK_MS = 300;

export interface PressWatch {
  readonly held: ReadonlySignal<boolean>;
  /** Starts listening; the result stops it. */
  readonly listen: () => () => void;
}

export function pressWatch(): PressWatch {
  const held = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pointers = new Set<number>();
  const keys = new Set<string>();
  const down = (): void => {
    clearTimeout(timer);
    held.value = true;
  };
  const up = (): void => {
    if (pointers.size || keys.size) return;
    clearTimeout(timer);
    timer = setTimeout(() => { held.value = false; }, CLICK_MS);
  };
  const listen = (): (() => void) => {
    const abort = new AbortController();
    const options = { capture: true, signal: abort.signal };
    window.addEventListener('pointerdown', e => { pointers.add(e.pointerId); down(); }, options);
    window.addEventListener('keydown', e => { keys.add(e.code); down(); }, options);
    const pointerUp = (e: PointerEvent) => { if (pointers.delete(e.pointerId)) up(); };
    window.addEventListener('pointerup', pointerUp, options);
    window.addEventListener('pointercancel', pointerUp, options);
    window.addEventListener('keyup', e => {
      // macOS can omit the letter's keyup during a Command shortcut.
      if (e.code === 'MetaLeft' || e.code === 'MetaRight') keys.clear();
      else if (!keys.delete(e.code)) return;
      up();
    }, options);
    // A release may go to another window. Field blur within this page must not count.
    const releaseAll = () => {
      pointers.clear();
      keys.clear();
      up();
    };
    window.addEventListener('blur', releaseAll, { signal: abort.signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); }, options);
    return () => {
      abort.abort();
      pointers.clear();
      keys.clear();
      clearTimeout(timer);
      held.value = false;
    };
  };
  return { held, listen };
}
