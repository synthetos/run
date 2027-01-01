import { afterEach, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { byAttr, one, root } from './tree.ts';
import { HomingOffNote } from '../src/workspace/homingNote.tsx';
import { BoardView } from '../src/workspace/views/BoardView.tsx';
import { boardTab, openBoard, viewRequest, visitTables, requestedPart } from '../src/workspace/boardNavigation.ts';
import { uiLevel } from '../src/workspace/jobWorkflow.ts';
import { clearDraft, setDraft } from '../src/workspace/boardFacts.ts';

vi.mock('../src/workspace/notes/usePublishNotes.ts', () => ({usePublishNotes: vi.fn()}));

const tabs = () => [...renderToString(h(BoardView,{model:null})).matchAll(/data-board-tab="([^"]+)"/g)].map(m=>m[1]);
afterEach(()=>{
  uiLevel.set('simple');
  openBoard('overview');
  viewRequest.value = null;
  clearDraft();
});

it('Simple offers Setup, Firmware and Backups and counts all drafts including table-only values',()=>{
  setDraft('xfr', 820);
  expect(tabs()).toEqual(['setup','firmware','backups']);
  expect(renderToString(h(BoardView,{model:null}))).toMatch(/Setup[^<]*<[^>]+>1</);
  uiLevel.set('advanced');
  expect(tabs()).toContain('axes');
  uiLevel.set('simple');
  expect(tabs()).toContain('setup');
});

it('Set up homing opens the switch places in Simple and the Axes table in Advanced',()=>{
  const button = one(root(h(HomingOffNote, {})), byAttr('data-action', 'homing-setup'));
  (button.props['onClick'] as () => void)();
  expect(viewRequest.value).toBe('board');
  expect(uiLevel.value.value).toBe('simple');
  expect(boardTab.value).toBe('setup');
  expect(requestedPart.value).toBe('switch');
  expect(tabs()).toContain('setup');
  uiLevel.set('advanced');
  (button.props['onClick'] as () => void)();
  expect(requestedPart.value).toBeNull();
  expect(boardTab.value).toBe('axes');
  expect(tabs()).toContain('axes');
  expect(visitTables.value).toBe(false);
});

it('a motor link requests the part only in Simple',()=>{
  openBoard('motors','motor2');
  expect(requestedPart.value).toBe('motor2');
  expect(tabs()).toContain('setup');
  uiLevel.set('advanced');
  openBoard('motors','motor2');
  expect(requestedPart.value).toBeNull();
  expect(boardTab.value).toBe('motors');
});
