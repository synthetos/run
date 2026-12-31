/** A tool Run does not know has one way forward, the same on Check and on Run (walk of PR 223, item 11). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { toolStore } from '../src/workspace/libraryStores.ts';
import { toolFocus } from '../src/workspace/toolNumbers.ts';
import { CheckCard } from '../src/workspace/views/check/CheckCard.tsx';
import { missingCutter, openMissingTool } from '../src/workspace/views/check/verdict.ts';
import { byAttr, one, root, text, type El } from './tree.ts';

const read = (source: string) => analyseBytes(new TextEncoder().encode(source), { dialect: 'tinyg-en', mode: 'full' }).result;
const eight = read('G21 G90\nT8 M6\nS12000 M3\nG0 X20 Y20\nG1 X30 F150\nM5\nM30\n');
const unnamed = read('G21 G90\nS12000 M3\nG0 X20 Y20\nG1 X30 F150\nM5\nM30\n');

beforeEach(() => { toolFocus.value = null; });
afterEach(() => { toolFocus.value = null; });

it('leads a named tool to the Library and an unnamed one to the tool question', () => {
  expect(missingCutter(eight)).toMatchObject({ number: 8, way: { id: 'tools', label: 'Library' } });
  expect(missingCutter(unnamed)).toMatchObject({ number: null, way: { id: 'analyze', label: 'Choose the tool' } });
  expect(missingCutter({ ...eight, segments: null })).toMatchObject({ number: null, way: null });
});

it('opens the Library at the missing number and adds nothing by itself', () => {
  const table = toolStore.value.peek();
  const views: string[] = [];
  openMissingTool(missingCutter(eight), v => views.push(v));
  expect(toolFocus.peek()).toBe(8);
  openMissingTool(missingCutter(unnamed), v => views.push(v));
  expect(views).toEqual(['tools', 'analyze']);
  // A tool saved here would carry a guessed size, and the finding would go away unanswered.
  expect(toolStore.value.peek()).toBe(table);
});

it('has the Library button in the finding’s row on Check, and no second link', () => {
  const views: string[] = [];
  let el: El | undefined;
  renderToString(h(() => { el = root(h(CheckCard, { result: eight, travel: null, onView: v => views.push(v) })); return null; }, null));
  const button = one(one(el!, byAttr('data-check', 'verdict')), byAttr('data-action', 'missing-tool'));
  expect(text(button)).toBe('Library');
  (button.props['onClick'] as () => void)();
  expect(views).toEqual(['tools']);
  expect(toolFocus.peek()).toBe(8);
  expect(text(el!)).not.toContain('to your tool table');
});
