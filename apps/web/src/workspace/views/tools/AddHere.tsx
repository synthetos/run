/** @jsxImportSource preact */
import { signal } from '@preact/signals';
import { analysisFile } from '../../analysisFile.ts';
import { ToolModal } from './ToolModal.ts';

interface Request {
  trigger: HTMLButtonElement;
  file: unknown;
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
    onSaved={n => { if (current.file === analysisFile.peek()?.key) current.pick(String(n)); }}/>;
}

export function AddHere({ pick, check = false }: Pick<Request, 'pick'> & { check?: boolean }) {
  // The question unmounts while the same file is being checked for a new connection.
  return <button type="button" class={check ? 'small' : 'small primary'} aria-haspopup="dialog"
    data-action="add-here" onClick={e => { request.value = { trigger: e.currentTarget, file: analysisFile.peek()?.key, check, pick }; }}>Add a tool</button>;
}
