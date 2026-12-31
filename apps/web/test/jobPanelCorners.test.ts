import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { all, byAttr, root, text, type El } from './tree.ts';
import { StockPanel } from '../src/workspace/views/stock/StockPanel.tsx';
import { sampleFixture } from '../src/workspace/library.ts';
import { SEED_JOB, illustrativeClamps, withSetup, type Job } from '../src/workspace/jobModel.ts';

it('pairs the bed coordinates and keeps the fixture editor hidden', () => {
  const pairs: El[] = [];
  renderToString(h(() => {
    const panel = root(h(JobSetupPanel, { step: 'stock', locked: false }));
    pairs.push(...all(panel, byAttr('class', 'field-grid corner-pair')));
    return null;
  }, null));
  expect(pairs).toHaveLength(1);
  for (const pair of pairs) {
    expect(all(pair, byAttr('data-size', 'row')).map(text)).toEqual(['Xmm', 'Ymm']);
    expect(text(pair)).not.toContain('Height');
  }
});


it('removing a fixture from a saved setup leaves the clamps alone', () => {
  const clamps = illustrativeClamps(SEED_JOB.setup.stock);
  const job = withSetup(SEED_JOB, { fixture: sampleFixture(), clamps });
  let patch: Partial<Job['setup']> = {};
  renderToString(h(() => {
    const panel = root(h(StockPanel, { job, advanced: false, material: null, shape: null, setCorner: () => {}, setStock: () => {}, setup: p => { patch = p; } }));
    const button = all(panel, byAttr('data-action', 'job-remove-fixture'))[0]!;
    (button.props.onClick as () => void)();
    return null;
  }, null));
  expect(patch).toEqual({ fixture: null });
});
