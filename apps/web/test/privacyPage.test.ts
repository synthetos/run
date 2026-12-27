import { expect, it } from 'vitest';
import { PrivacyPage } from '../src/pages/privacy/PrivacyPage.tsx';
import { byAttr, one, root, text } from './tree.ts';

it('marks the notice as a draft and distinguishes local work from account sync', () => {
  const page = root(PrivacyPage({ build: { version: '1.0.0', sha: 'a'.repeat(40) } }));
  const copy = text(one(page, byAttr('id', 'main')));
  expect(copy).toContain('Draft — not yet approved');
  expect(copy).toContain('does not automatically sync');
  expect(copy).toContain('at least 365 days');
  for (const name of ['run_oauth', 'run_sid', 'acct_oauth', 'acct_authorize', 'acct_manage', 'acct_sid']) {
    expect(copy).toContain('__Host-' + name);
  }
});
