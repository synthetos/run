/** @jsxImportSource preact */
import { useState } from 'preact/hooks';
import { ToolModal } from './ToolModal.ts';

export function canAddHere(): boolean {
  return typeof location !== 'undefined' && ['staging.run.synthetos.com', 'localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
}

/** Use the library's draft and validation. Only a successful save answers the question. */
export function AddHere({ pick, check = false }: { pick: (number: string) => void; check?: boolean }) {
  const [trigger, open] = useState<HTMLButtonElement | null>(null);
  return <>
    <button type="button" class={check ? 'small' : 'small primary'} aria-haspopup="dialog"
      data-action="add-here" onClick={e => open(e.currentTarget)}>{check ? 'Library' : 'Add a tool'}</button>
    {trigger && <ToolModal entry={null} focusTarget={trigger} onClose={() => open(null)} onSaved={n => pick(String(n))}/>}
  </>;
}
