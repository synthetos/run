import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';

it('keeps the three machine heights ordered in both modes with zero facts only in advanced', () => {
  for (const advanced of [false, true]) {
    const html = renderToString(h(PlacePanel, { job: SEED_JOB, edit: () => undefined, advanced, travel: null }));
    expect(html).toMatch(/data-height="stock".*data-height="fixture".*data-height="bed"/);
    expect(html.includes('Planned zero · machine mm')).toBe(advanced);
  }
});
