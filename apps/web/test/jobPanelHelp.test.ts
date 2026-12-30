import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';

it('keeps setup help on the headings', () => {
  const html = renderToString(h(JobSetupPanel, { step: 'stock', locked: false, onView: () => {} }));
  for (const [key, word] of Object.entries({ 'bed-source': 'Bed', 'stock-position': 'Stock', 'fixture-position': 'Fixture', 'job-datum': 'Place job' })) {
    expect(html).toContain(`aria-label="${word} help" aria-describedby="${key}-help"`);
    expect(html.match(/<h2[\s\S]*?<\/h2>/g)?.join('')).toContain(key + '-help');
  }
});
