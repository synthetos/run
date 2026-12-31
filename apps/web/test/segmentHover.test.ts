/** The chosen part of a segmented control keeps its own colours under the pointer (walk of 2026-12-31). */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('../src/styles/board-settings.css', import.meta.url), 'utf8');

it('the hover colour of a segment leaves the chosen one alone', () => {
  const hover = css.split('\n').filter(line => line.startsWith('.segmented') && line.includes(':hover'));
  expect(hover.length).toBeGreaterThan(0);
  for (const rule of hover) expect(rule).toContain(':not([aria-checked="true"])');
  // Two classes and the state outrank the page's own `button:hover` (workspace.css).
  expect(css).toMatch(/\.segmented \.segment\[aria-checked="true"\][^{]*\{ background: var\(--blue\); color: var\(--on-blue\)/);
});
