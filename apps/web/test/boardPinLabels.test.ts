import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { BoardPicture } from '../src/workspace/views/board/picture/BoardPicture.tsx';
import { v8 } from '../src/workspace/views/board/picture/tinygV8h.ts';
import { tinygV8, v8Pins } from '../src/workspace/boardFacts.ts';

it('names each abbreviated header button with its printed legend and full pin details', () => {
  const svg = renderToString(h(BoardPicture, { drawing:v8,pins:v8Pins(tinygV8()),selected: null, settings: {}, onSelect: () => undefined }));
  for (const connector of v8.connectors) {
    for (const pin of connector.pins) expect(svg).toContain(`aria-label="${connector.label}: ${pin.name}"`);
  }
  expect(svg).toContain('X and Y switches: Xmin');
  expect(svg).toContain('Spindle, coolant: Cool');
  expect(svg).toContain('Power: +Vmot');
});
