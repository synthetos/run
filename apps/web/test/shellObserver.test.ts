import { signal } from '@preact/signals';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { AppShell } from '../src/workspace/AppShell.ts';

const build = { version: '1.2.3', sha: 'a'.repeat(40) };

it.each([
  { live: false, observing: true, released: false, controls: true, warning: false },
  { live: false, observing: false, released: true, controls: false, warning: true },
  { live: false, observing: true, released: true, controls: true, warning: true },
  { live: true, observing: true, released: true, controls: false, warning: false },
  { live: false, observing: false, released: false, controls: false, warning: false },
] as const)('live $live observing $observing released $released keeps requests and W29 independent', ({ live, observing, released, controls, warning }) => {
  const role = signal({ observing, held: observing ? ['mill'] : [], own: [], released: released ? ['lathe'] : [] });
  const html = renderToString(h(AppShell, { build, role, liveTab: signal(live) }));
  expect(html.includes('data-safety="W29"')).toBe(warning);
  expect(html.includes('data-region="observer"')).toBe(controls || warning);
  expect(html.includes('data-action="pause-request"')).toBe(controls);
  expect(html.includes('data-action="stop-job-request"')).toBe(controls);
  expect(html.indexOf('data-region="overlay-banners"')).toBeLessThan(html.indexOf('data-screen="job"'));
});
