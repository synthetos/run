import { h, type ComponentChild } from 'preact';
import { useState } from 'preact/hooks';
import { arrowStep, readNumber, stepNumber } from '../fields/readNumber.ts';

/** The tool's number, told while typing so a clash shows at once. Text that is no number stays, told as NaN, so Save refuses it. */
export function ToolNumberInput({ number, onNumber }: { readonly number: number; readonly onNumber: (n: number) => void }): ComponentChild {
  const [draft, setDraft] = useState<string | null>(null);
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
      if (readNumber((e.currentTarget as HTMLInputElement).value) !== null) setDraft(null);
    },
    onKeyDown: (e: KeyboardEvent) => {
      const way = arrowStep(e);
      if (way === null) return;
      e.preventDefault();
      const now = readNumber((e.currentTarget as HTMLInputElement).value);
      const next = now === null ? 0 : stepNumber(now, 1, way);
      if (next < 1) return;
      setDraft(null);
      onNumber(next);
    },
  });
}
