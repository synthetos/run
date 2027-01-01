/** @jsxImportSource preact */
import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { ToolModal } from './ToolModal.ts';

interface Request {
  trigger: HTMLButtonElement;
  check: boolean;
  pick: (number: string) => void;
}

const request = signal<Request | null>(null);

function close(): void {
  request.value = null;
}

/** Keep the library form outside the question row and its layout rules. */
export function AddHereDialog({ check = false }: { check?: boolean }) {
  const current = request.value;
  if (current?.check !== check) return null;
  return <ToolModal entry={null} focusTarget={current.trigger} onClose={close}
    onSaved={n => current.pick(String(n))}/>;
}

export function AddHere({ pick, check = false }: Pick<Request, 'pick'> & { check?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const trigger = button.current;
    return () => {
      if (request.peek()?.trigger === trigger) close();
    };
  }, []);
  return <button ref={button} type="button" class={check ? 'small' : 'small primary'} aria-haspopup="dialog"
    data-action="add-here" onClick={e => { request.value = { trigger: e.currentTarget, check, pick }; }}>Add a tool</button>;
}
