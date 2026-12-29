import { expect, it } from 'vitest';
import { fetchAccount } from '../src/cloud/account.ts';
import { eligible } from '../src/pendant/sessionGuard.ts';

it('requires both the staging host and an explicit session grant', async () => {
  const read = async (pendant: unknown, canConnect = true) => (await fetchAccount(async () =>
    Response.json({ signIn: true, account: { subject: 'member', canConnect }, pendant }))).signedIn;
  const staging = 'staging.run.synthetos.com';
  expect(eligible(staging, await read(true))).toBe('member');
  expect(eligible('run.synthetos.com', await read(true))).toBeNull();
  expect(eligible(staging, await read('on'))).toBeNull();
  expect(eligible(staging, await read(false))).toBeNull();
  expect(eligible(staging, await read(true, false))).toBeNull();
  expect(eligible(staging, null)).toBeNull();
});
