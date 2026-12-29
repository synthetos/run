import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';

it('pairs corner coordinates separately from fixture height', () => {
  const html = renderToString(h(JobSetupPanel, { step: 'stock', locked: false, onView: () => {} }));
  const pairs = html.match(/<div class="field-grid corner-pair">.*?<\/div>/g) ?? [];
  expect(pairs).toHaveLength(2);
  for (const pair of pairs) {
    expect(pair).toContain('Corner X');
    expect(pair).toContain('Corner Y');
    expect(pair).not.toContain('Height');
  }
});
