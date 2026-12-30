import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { all, byAttr, root, text, type El } from './tree.ts';

it('pairs corner coordinates separately from fixture height', () => {
  const pairs: El[] = [];
  renderToString(h(() => {
    const panel = root(h(JobSetupPanel, { step: 'stock', locked: false }));
    pairs.push(...all(panel, byAttr('class', 'field-grid corner-pair')));
    return null;
  }, null));
  expect(pairs).toHaveLength(2);
  for (const pair of pairs) {
    expect(all(pair, byAttr('data-size', 'row')).map(text)).toEqual(['Corner Xmm', 'Corner Ymm']);
    expect(text(pair)).not.toContain('Height');
  }
});
