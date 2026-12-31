import { h, type ComponentChild } from 'preact';
import { numberDraft } from '../numberField.ts';

/** The whole text must be a number: a field that drops what it cannot read turns "−5" into 5 and "7,5" into 75. */
function heightOf(text: string): number | null {
  const plain = text.trim().replace(/^−/, '-');
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(plain) ? Number(plain) + 0 : null;
}

interface SafeZ {
  readonly safe: number;
  readonly enabled: boolean;
  readonly setSafeZ: (height: number) => void;
}

/**
 * The text is the user's until they leave the field or press Enter; only then is it saved, and only if all
 * of it is a number. Saving on every key made "-" a 0 and "-5" a 5, which sends Z up instead of leaving it.
 */
export function safeZField({ safe, enabled, setSafeZ }: SafeZ): ComponentChild {
  const put = (input: HTMLInputElement, height: number): void => {
    input.value = String(height);
    if (height !== safe) setSafeZ(height);
  };
  const edit = {
    onChange: (e: Event) => {
      const input = e.currentTarget as HTMLInputElement;
      put(input, heightOf(input.value) ?? safe);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const input = e.currentTarget as HTMLInputElement;
      const height = heightOf(input.value);
      if (height !== null) put(input, Math.round((height + (e.key === 'ArrowUp' ? 1 : -1)) * 10000) / 10000);
    },
  };
  return h('input', {
    type: 'text',
    inputmode: 'decimal',
    ...numberDraft(safe),
    ...(enabled ? edit : { disabled: true }),
    'aria-label': 'Safe Z height in machine coordinates, mm',
    'data-machine-control': 'zero',
    title: 'Machine Z that Go rises to before X and Y move; never lower than Z is now.',
  });
}
