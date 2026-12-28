import { afterEach, expect, it } from 'vitest';
import { librarySavedText, librarySyncView } from '../src/workspace/cloud/librarySync.ts';
import { refusal } from '../src/workspace/cloud/recordReaders.ts';
import { GATE_NEW, GATE_SOON, GATE_TEXT } from '../src/gate/SignInGate.tsx';

import { SIGNED_OUT, UNAVAILABLE } from '../src/live/AccountPanel.tsx';
import { NOT_OFFERED } from '../src/workspace/AccountMenu.tsx';

const initial = librarySyncView.value;
afterEach(() => { librarySyncView.value = initial; });

it('describes access without promising automatic enrolment', () => {
  expect(GATE_NEW).toBe('Accounts are invite-only for now.');
  expect(GATE_SOON).toBe('Sign-in is unavailable on this site. Accounts are invite-only for now.');
  expect(GATE_TEXT).not.toContain('one click');
});

it('explains recovery when local storage is blocked or account space runs out', () => {
  expect(librarySavedText(false)).toContain('allow storage');
  expect(librarySavedText(false)).toContain('Not saved');
  librarySyncView.value = { ...initial, mode: 'account', status: 'quota' };
  expect(librarySavedText(true)).toContain('Free up space');
});

it('gives a next step with a record validation failure', () => {
  expect(refusal('machine', { name: 'Mill' })).toContain('Check the fields');
});

it('distinguishes an unavailable account check, signed out and sign-in disabled', () => {
  expect(UNAVAILABLE).toBe('Run could not check your account. Check your connection and reload the page.');
  expect(SIGNED_OUT).toBe('Sign in with your Synthetos account to connect a machine. Accounts are invite-only for now.');
  expect(NOT_OFFERED).toBe('Sign-in is unavailable on this site. Accounts are invite-only for now.');
});
