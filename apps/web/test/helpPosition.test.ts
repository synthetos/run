/** Where help opens on a phone: never over the button that opens it. */
import { expect, it } from 'vitest';
import { sheetTop } from '../src/shell/helpPosition.ts';

it.each([
  ['at the bottom, clear of a button higher up', { top: 400, bottom: 424 }, 150, 678],
  ['above a button it would cover', { top: 707, bottom: 731 }, 150, 539],
  ['above a button whose tap area it would touch', { top: 650, bottom: 674 }, 150, 482],
  ['at the bottom when there is no room above', { top: 100, bottom: 124 }, 790, 38],
  ['from the top edge when it is taller than the screen', { top: 400, bottom: 424 }, 900, 8],
] as const)('%s', (_, button, height, top) => {
  expect(sheetTop(button, height, 844)).toBe(top);
});
