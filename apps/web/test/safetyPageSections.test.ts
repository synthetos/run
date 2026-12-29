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

it('puts one initially hidden installation offer in the computer sheet only', () => {
  const html = renderToString(h(SafetyPage, { build: { version: '1.2.3', sha: 'a'.repeat(40) } }));
  const computer = html.slice(html.indexOf('id="computer"'), html.indexOf('id="report"'));
  expect(computer).toMatch(/<li hidden id="install-run">Chrome can close a hidden tab during a long job\. Run in its own app window is far less likely to be closed\./);
  expect(html.split('Install Run as an app')).toHaveLength(2);
});
