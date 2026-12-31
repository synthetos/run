import { h } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

const codes = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'];
const label = 'Work coordinate system';

interface Props {
  reported: string;
  disabled: boolean;
  reason: string | null;
  choose: (system: number) => Promise<void>;
}

function cursor(key: string, i: number): number | undefined {
  switch (key) {
    case 'Home': return 0;
    case 'End': return codes.length - 1;
    case 'ArrowLeft':
    case 'ArrowUp': return Math.max(0, i - 1);
    case 'ArrowRight':
    case 'ArrowDown': return Math.min(codes.length - 1, i + 1);
    default: return undefined;
  }
}

export function placeList(list: HTMLElement, button: HTMLElement) {
  const rail = list.closest('.run-inspector')?.getBoundingClientRect();
  const anchor = button.getBoundingClientRect();
  const above = anchor.top - Math.max(0, rail?.top ?? 0);
  const below = Math.min(innerHeight, rail?.bottom ?? innerHeight) - anchor.bottom;
  const down = above < list.offsetHeight + 8 && below > above;
  list.style.top = (down ? anchor.bottom : anchor.top - list.offsetHeight) + 'px';
  list.style.left = anchor.left + 'px';
}

// The highlight is local. Only a report from the board can change the button.
export function SystemPicker({ reported, disabled, reason, choose }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLSpanElement>(null);
  const waiting = useRef(false);
  const [index, highlight] = useState<number | null>(null);
  const open = index !== null && !disabled;
  useLayoutEffect(() => {
    if (!open) {
      if (index !== null) close();
      return;
    }
    const popup = list.current;
    const anchor = button.current;
    if (!popup || !anchor) return;
    const align = () => placeList(popup, anchor);
    align();
    window.addEventListener('resize', align);
    window.addEventListener('scroll', align, true);
    popup.focus({ preventScroll: true });
    const outside = (e: Event) => {
      if (e.target instanceof Node && !button.current?.parentNode?.contains(e.target)) highlight(null);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      window.removeEventListener('resize', align);
      window.removeEventListener('scroll', align, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [open]);
  function close() {
    highlight(null);
    button.current?.focus({ preventScroll: true });
  }
  async function commit(i: number) {
    if (!open || waiting.current) return;
    close();
    if (codes[i] === reported) return;
    waiting.current = true;
    try { await choose(i + 1); } finally { waiting.current = false; }
  }
  function key(e: KeyboardEvent) {
    if (index === null) return;
    if (e.key === 'Tab') { highlight(null); return; }
    e.stopPropagation();
    e.preventDefault();
    const next = cursor(e.key, index);
    if (next !== undefined) highlight(next);
    if (e.key === 'Escape') close();
    if (!e.repeat && (e.key === 'Enter' || e.key === ' ')) void commit(index);
  }
  return h('span', { class: 'system-picker' },
    h('button', {
      type: 'button', ref: button, 'aria-disabled': disabled || undefined, title: reason ?? undefined,
      'aria-label': label, 'aria-haspopup': 'listbox', 'aria-expanded': open,
      'data-machine-control': 'offset',
      onClick: () => { if (!disabled && !waiting.current) highlight(open ? null : Math.max(0, codes.indexOf(reported))); },
    }, reported || '—'),
    open && h('span', {
      role: 'listbox', ref: list, tabIndex: -1, 'aria-label': label,
      'aria-activedescendant': 'system-' + index, onKeyDown: key,
    }, codes.map((code, i) => h('span', {
      role: 'option', id: 'system-' + i, key: code, 'aria-selected': code === reported,
      class: i === index ? 'highlight' : '', onClick: () => void commit(i),
    }, code))));
}
