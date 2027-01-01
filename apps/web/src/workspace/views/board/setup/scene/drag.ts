import type { Kind } from './places.ts';

type Hand = { id: number; kind: Kind; x: number; y: number; moved: boolean; button: HTMLButtonElement };

// Only the illustration starts a touch drag. The rest of the card scrolls normally.
export function watchDrag(
  grid: Element,
  move: (kind: Kind, x: number, y: number, drop: boolean) => void,
  clear: () => void,
  busy: (moving: boolean) => void,
) {
  const events = new AbortController();
  const opts = { signal: events.signal, capture: true };
  let hand: Hand | null = null;
  let suppress: HTMLButtonElement | null = null;
  function end(cancel: boolean) {
    if (!hand) return;
    const { id, button, moved } = hand;
    hand = null;
    if (cancel || moved) suppress = button;
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    if (moved) busy(false);
    clear();
  }
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (hand) {
        end(true);
        return;
      }
      suppress = null;
      if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
      const button = e.target.closest<HTMLButtonElement>('button[data-part]:enabled:not([data-fixed=true])');
      if (!button || !grid.contains(button) || (e.pointerType === 'touch' && !e.target.matches('img,span'))) return;

      hand = { id: e.pointerId, kind: button.dataset.part as Kind, x: e.clientX, y: e.clientY, moved: false, button };
    },
    opts,
  );
  document.addEventListener(
    'pointermove',
    (e) => {
      if (hand?.id !== e.pointerId) return;
      if (!hand.moved && Math.hypot(hand.x - e.clientX, hand.y - e.clientY) <= 6) return;
      if (!hand.moved) {
        hand.button.setPointerCapture(e.pointerId);
        busy(true);
      }
      hand.moved = true;
      move(hand.kind, e.clientX, e.clientY, false);
    },
    opts,
  );
  document.addEventListener(
    'pointerup',
    (e) => {
      if (hand?.id !== e.pointerId) return;
      if (hand.moved) move(hand.kind, e.clientX, e.clientY, true);
      end(false);
    },
    opts,
  );
  function cancel(e: PointerEvent) {
    if (e.pointerId === hand?.id) end(true);
  }
  document.addEventListener('lostpointercapture', (e) => { if (e.target === hand?.button) cancel(e); }, opts);
  document.addEventListener('pointercancel', cancel, opts);
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') end(true);
    },
    opts,
  );
  // Changing focus to the part blurs the previous button, not the window.
  window.addEventListener('blur', () => end(true), { signal: events.signal });
  blockClick(opts, () => suppress);
  return () => {
    events.abort();
    end(true);
  };
}

function blockClick(opts: AddEventListenerOptions, read: () => HTMLButtonElement | null) {
  document.addEventListener(
    'click',
    (e) => {
      const suppress = read();
      if (e.detail && suppress && e.target instanceof Node && suppress.contains(e.target)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    opts,
  );
}
