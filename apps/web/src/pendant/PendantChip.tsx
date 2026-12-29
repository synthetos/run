/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import { PairPopover } from './PairPopover.tsx';
import { startPairing, type PairState } from './pcPairing.ts';
import type { pendantView } from './pendantView.ts';

function label(state: PairState | null): string {
  if (!state) return 'Pair pendant';
  if (state.phase === 'connected') return 'Pendant connected';
  if (state.phase === 'disconnected') return 'Pendant disconnected';
  return 'Pairing…';
}

interface Props {
  subject: string;
  read: () => ReturnType<typeof pendantView>;
}

export function PendantChip({ subject, read }: Props) {
  const [state, setState] = useState<PairState | null>(null);
  const [open, setOpen] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const connected = state?.phase === 'connected';

  useEffect(() => () => stop.current?.(), []);
  function dismiss() {
    if (!connected && state?.phase !== 'disconnected') {
      stop.current?.();
      setState(null);
    }
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      dismiss();
      button.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, state?.phase]);

  function pair() {
    stop.current?.();
    stop.current = startPairing({ subject, read, change: setState });
    setOpen(true);
  }
  function act() {
    if (state?.phase === 'disconnected') return pair();
    stop.current?.();
    setState(null);
    setOpen(false);
    button.current?.focus();
  }
  function toggle() {
    if (open) dismiss();
    else if (state) setOpen(true);
    else pair();
  }
  return <div class="pendant" ref={root} data-phase={state?.phase ?? 'idle'}>
    <button type="button" class="pendant-chip" ref={button} onClick={toggle}
      aria-expanded={open} aria-controls={open ? 'pendant-panel' : undefined} aria-label={label(state)} title={label(state)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
        <rect x="3.5" y="1.5" width="9" height="13" rx="2" />
        <path d="M6.5 12h3M6 5.5h4M8 3.5v4" />
      </svg>
      <span>{label(state)}</span>
    </button>
    {open && state && <PairPopover state={state} act={act} />}
  </div>;
}
