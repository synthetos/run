import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { PlacePanel } from '../src/workspace/views/PlacePanel.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';

it('shows planned zero under More in Simple and directly in Advanced', () => {
  for (const advanced of [false, true]) {
    const html = renderToString(h(PlacePanel, { job: SEED_JOB, edit: () => undefined, advanced, travel: null }));
    expect(html).toContain('data-job="planned-zero"');
    expect(html.includes("job-more-zero")).toBe(!advanced);
  }
});
