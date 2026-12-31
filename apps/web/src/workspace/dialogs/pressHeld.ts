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
  const down = (): void => {
    clearTimeout(timer);
    held.value = true;
  };
  const up = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => { held.value = false; }, CLICK_MS);
  };
  const listen = (): (() => void) => {
    const abort = new AbortController();
    const options = { capture: true, signal: abort.signal };
    for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, down, options);
    for (const type of ['pointerup', 'pointercancel', 'keyup']) window.addEventListener(type, up, options);
    // The release may go to another window. Not in capture: a press on a button also takes the focus from a field.
    window.addEventListener('blur', up, { signal: abort.signal });
    return () => {
      abort.abort();
      clearTimeout(timer);
      held.value = false;
    };
  };
  return { held, listen };
}
