import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { SafetyPage } from '../src/pages/safety/SafetyPage.ts';
import { versionLabel } from '../src/build-info/buildInfo.ts';

it('keeps the six numbered sheets, sign-out rule and build reference in the safety page', () => {
  const build = { version: '1.2.3', sha: 'a'.repeat(40) };
  const html = renderToString(h(SafetyPage, { build }));
  expect([...html.matchAll(/class="sheet" id="([^"]+)"/g)].map(match => match[1])).toEqual([
    'what-it-is', 'cannot-guarantee', 'stopping', 'e-stop', 'computer', 'report',
  ]);
  expect(html).toContain('data-safety-rule="sign-out"');
  expect(html).toContain('this page: <span class="mono">' + versionLabel(build) + '</span>');
});
