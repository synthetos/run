import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { BoardIllustration } from '../src/workspace/views/board/illustration.tsx';

it('names each abbreviated header button with its printed legend and full pin details', () => {
  const svg = renderToString(h(BoardIllustration, { selected: null, settings: {}, onSelect: () => undefined }));
  for (const [ref, print, name] of [
    ['J8.2', '3V3', '3.3v'], ['J7.2', '3V3', '3.3v'], ['J6.2', '3V3', '3.3v'],
    ['J6.3', 'SPIN', 'Spindle'], ['J6.4', 'DIR', 'SpinDir'],
    ['J6.5', 'PWM', 'SpinPWM'], ['J6.6', 'COOL', 'Coolant'],
  ] as const) {
    expect(svg).toContain(`aria-label="${print} — ${ref} ${name}: `);
  }
});
