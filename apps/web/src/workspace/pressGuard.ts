/**
 * Start, its tick, Resume and "Open another file" come up where another button stood (DP-1): the second press of a
 * double press on "Run again" must not start the job. A press takes only when it began `PRESS_GUARD_MS` after the
 * control was drawn or became enabled, and on this control. Nothing shows it: the early press is simply not taken.
 *
 * Never for Pause, Stop job, Spindle off or anything else that stops: those act on every press (pressAction.ts).
 *
 * The control needs its own `key`, so that it is a new element and not the one that stood there.
 */
export const PRESS_GUARD_MS = 500;

interface Seen {
  enabled: boolean;
  /** When it was drawn, or became enabled. */
  since: number;
  /** When the press that is under way on it began. */
  pressed: number | null;
}

const seen = new WeakMap<EventTarget, Seen>();

const NOT_ENABLED: Seen = { enabled: false, since: 0, pressed: null };

/** Called with the element after every drawing. */
function drawn(el: HTMLElement, enabled: boolean, now: () => number): void {
  const before = seen.get(el) ?? NOT_ENABLED;
  const state = { ...before, enabled };
  seen.set(el, state);
  if (!enabled || before.enabled) return;
  state.since = now();
  state.pressed = null;
  // A busy page shows it later than it was made.
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => {
    const s = seen.get(el);
    if (s !== undefined) s.since = Math.max(s.since, now());
  });
}

/** A click on the words of a label comes again on its box, as part of the same press. */
const endsPress = (event: MouseEvent): boolean =>
  (event.currentTarget as Element).tagName !== 'LABEL' || (event.target as Element).tagName === 'INPUT';

function takes(event: MouseEvent, state: Seen, ms: number): boolean {
  // No pointer: the keyboard or a screen reader.
  const began = event.detail === 0 ? event.timeStamp : state.pressed;
  if (endsPress(event)) state.pressed = null;
  return began !== null && began - state.since >= ms;
}

interface GuardTimes {
  readonly ms?: number;
  readonly now?: () => number;
}

export interface GuardHandlers {
  readonly ref: (el: HTMLElement | null) => void;
  readonly onPointerDown: (event: PointerEvent) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
  /** A click with no event (a programmatic one) acts. */
  readonly onClick: (event?: MouseEvent) => void;
}

/** The handlers of a guarded control. New ones at every drawing: that is how `ref` sees it become enabled. */
export function pressGuard(enabled: boolean, action: () => void = () => undefined, { ms = PRESS_GUARD_MS, now = () => performance.now() }: GuardTimes = {}): GuardHandlers {
  return {
    ref: (el) => { if (el !== null) drawn(el, enabled, now); },
    onPointerDown: (event) => {
      const state = seen.get(event.currentTarget!);
      if (state !== undefined) state.pressed = event.timeStamp;
    },
    onKeyDown: (event) => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); },
    onClick: (event) => {
      const state = event && seen.get(event.currentTarget!);
      if (event && state && !takes(event, state, ms)) event.preventDefault();
      else action();
    },
  };
}
