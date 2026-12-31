import { h, type ComponentChild } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { readNumber, stepNumber } from '../fields/readNumber.ts';

/** The tool's number, told while typing so a clash shows at once. Text that is no number gives the last one back on leaving. */
export function ToolNumberInput({ number, onNumber }: { readonly number: number; readonly onNumber: (n: number) => void }): ComponentChild {
  const [draft, setDraft] = useState<string | null>(null);
  const last = useRef(number);
  const tell = (text: string): void => {
    setDraft(text);
    onNumber(readNumber(text) ?? NaN);
  };
  return h('input', {
    type: 'text',
    inputmode: 'numeric',
    value: draft ?? String(number),
    'data-tool-field': 'number',
    onInput: (e: Event) => tell((e.currentTarget as HTMLInputElement).value),
    onChange: (e: Event) => {
      const n = readNumber((e.currentTarget as HTMLInputElement).value);
      if (n === null) onNumber(last.current);
      else last.current = n;
      setDraft(null);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const now = readNumber((e.currentTarget as HTMLInputElement).value);
      const next = now === null ? 0 : stepNumber(now, 1, e.key === 'ArrowUp' ? 1 : -1);
      if (next < 1) return;
      last.current = next;
      setDraft(null);
      onNumber(next);
    },
  });
}
