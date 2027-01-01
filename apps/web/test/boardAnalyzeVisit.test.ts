import { useAnalysis } from '../src/workspace/views/useAnalysis.ts';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { OverviewTab } from '../src/workspace/views/board/overview.tsx';
import { AnalyzeView } from '../src/workspace/views/AnalyzeView.tsx';

import { accountIdentity } from '../src/live/account.ts';
import { boardView } from './boardViews.ts';

it('does not point members without permission at an absent Connect button', () => {
  const prior = accountIdentity.value;
  try {
    accountIdentity.value = { subject: 'usr_member', display: '@member', canConnect: false };
    const page = renderToString(h(OverviewTab, { view: null }));
    expect(page).toContain('Connecting is open to testers for now.');
    expect(page).not.toContain('Use Connect');
  } finally {
    accountIdentity.value = prior;
  }
});

it('offers a path past the drawing before its first terminal and names the visible Connect control', () => {
  const known = renderToString(h(OverviewTab, { view: boardView({}) }));
  expect(known).toContain('Skip to board details');
  expect(known).toContain('data-pin=');
  expect(known.indexOf('Skip to board details')).toBeLessThan(known.indexOf('data-pin='));
  const off = renderToString(h(OverviewTab, { view: null }));
  expect(off).toContain('Use Connect at the top');
  expect(off).not.toContain('GETs only');
});

it('names the analysis region and offers a direct route to the file step', () => {
  const page = renderToString(h(() => h(AnalyzeView, { analysis: useAnalysis(null), onView: () => {} }), null));
  expect(page).toContain('aria-label="Job analysis"');
  expect(page).toContain('Go to File');
  expect(page).toContain('No file open.');
});
