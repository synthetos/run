/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useDialogDismiss } from '../workspace/dialogs/useDialogDismiss.ts';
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
  subscribe: (sample: () => void) => () => void;
}

function PairDialog(props: { state: PairState; act: () => void; dismiss: () => void; trigger: HTMLButtonElement | null }) {
  const { ref } = useDialogDismiss(props.dismiss, false, props.trigger);
  return <div class="dialog-wrap pendant-wrap" role="presentation" ref={ref}>
    <PairPopover state={props.state} act={props.act} />
  </div>;
}

export function PendantChip({ subject, read, subscribe }: Props) {
  const [state, setState] = useState<PairState | null>(null);
  const [open, setOpen] = useState(false);
  const stop = useRef<(() => void) | null>(null);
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

  function pair() {
    stop.current?.();
    setOpen(true);
    let paired = false;
    stop.current = startPairing({ subject, read, subscribe, change(next) {
      if (next.phase === 'connected' && !paired) {
        paired = true;
        setOpen(false);
      }
      setState(next);
    } });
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
  return <div class="pendant" data-phase={state?.phase ?? 'idle'}>
    <button type="button" class="pendant-chip" ref={button} onClick={toggle}
      aria-expanded={open} aria-controls={open ? 'pendant-panel' : undefined} aria-label={label(state)} title={label(state)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
        <rect x="3.5" y="1.5" width="9" height="13" rx="2" />
        <path d="M6.5 12h3M6 5.5h4M8 3.5v4" />
      </svg>
      <span>{label(state)}</span>
    </button>
    {open && state && <PairDialog state={state} act={act} dismiss={dismiss} trigger={button.current} />}
  </div>;
}
