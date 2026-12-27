import { afterEach, expect, it } from 'vitest';
import { pendingStatus } from '../src/workspace/cloud/PendingProjects.tsx';
import { librarySyncView, type SyncView } from '../src/workspace/cloud/librarySync.ts';

const initial = librarySyncView.peek();
afterEach(() => { librarySyncView.value = initial; });

it.each([
  ['quota', 'Account storage is full.'],
  ['refused', 'Upload failed. Check the files in Projects.'],
  ['retry', 'Waiting to retry.'],
  ['saving', 'Saving projects…'],
] as const)('shows %s guidance only while a project is queued', (status, expected) => {
  librarySyncView.value = { ...initial, mode: 'account', status, pendingProjects: ['Plate'] };
  expect(pendingStatus()).toBe(expected);
  librarySyncView.value = { ...librarySyncView.peek(), pendingProjects: [] };
  expect(pendingStatus()).toBeNull();
});

it.each([
  [401, 'Sign in again to sync your projects.'],
  [503, 'Account sync is unavailable.'],
] as const)('reports %i even when local fallback says saved, then clears it on recovery', (unavailable, expected) => {
  const pending: SyncView = { ...initial, mode: 'local', status: 'saved', pendingProjects: ['Plate'] };
  librarySyncView.value = { ...pending, unavailable };
  expect(pendingStatus()).toBe(expected);
  librarySyncView.value = { ...pending, mode: 'account', status: 'saving' };
  expect(pendingStatus()).toBe('Saving projects…');
  librarySyncView.value = { ...pending, unavailable, pendingProjects: [] };
  expect(pendingStatus()).toBeNull();
});
