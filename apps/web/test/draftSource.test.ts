import { afterEach, expect, it } from 'vitest';
import { clearDraft, draftSource, draftStore, replaceStoredDraft, setDraft } from '../src/workspace/boardFacts.ts';
import { applyPatch } from '../src/workspace/views/board/setup/changes.ts';

afterEach(() => clearDraft());

it('treats an old draft or an absent or different value as stored', () => {
  draftStore.set({ xvm: 700 });
  expect(draftSource('xvm', 700)).toBe('stored');
  setDraft('xvm', 900, 'hand');
  expect(draftSource('xvm', 700)).toBe('stored');
  expect(draftSource('xvm', 900)).toBe('hand');
  setDraft('xvm', 900);
  expect(draftSource('xvm', 900)).toBe('stored');
});

it('tracks individual setup edits and forgets their origin on replacement or removal', () => {
  setDraft('xvm', 900, 'stored');
  applyPatch({}, { xvm: 800, yvm: 700 }, setDraft);
  expect(draftSource('xvm', 800)).toBe('hand');
  clearDraft(['xvm']);
  expect(draftSource('yvm', 700)).toBe('hand');
  draftStore.set({ xvm: 800, yvm: 700 });
  expect(draftSource('xvm', 800)).toBe('stored');
  replaceStoredDraft({ yvm: 700 });
  expect(draftSource('yvm', 700)).toBe('stored');
  expect(draftStore.value.value).toEqual({ yvm: 700 });
});

it('clears hand origins when all changes are discarded', () => {
  setDraft('xsn', 1, 'hand');
  clearDraft();
  draftStore.set({ xsn: 1 });
  expect(draftSource('xsn', 1)).toBe('stored');
});
