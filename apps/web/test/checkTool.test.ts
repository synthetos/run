/** The tool question on Check (first walk 2, findings 5 and 16): picked in the card, and T0 is a file that names none. */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { activeTool, withJobChange } from '../src/preview/activeTool.ts';
import { carvePlan } from '../src/preview/carveTools.ts';
import { advisorOperations, setOperationField, spindleToolChoice } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, SEED_JOB } from '../src/workspace/jobModel.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { toolStore } from '../src/workspace/libraryStores.ts';
import { CheckCard } from '../src/workspace/views/check/CheckCard.tsx';
import { missingCutter } from '../src/workspace/views/check/verdict.ts';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const CUT = 'S12000 M3\nG0 X20 Y20\nG1 X30 F150\n';
const NONE = 'G21 G90\n' + CUT + 'M5\nM30\n';
const T0 = 'G21 G90\nT0 M6\n' + CUT + 'M5\nM30\n';
const before = toolStore.value.peek();

function open(source: string) {
  const bytes = new TextEncoder().encode(source);
  const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
  currentFile.value = { name: 'part.nc', bytes, preview };
  return preview;
}
type Extra = Partial<Parameters<typeof CheckCard>[0]>;
function card(result: ReturnType<typeof open>, extra: Extra = {}): El {
  let el: El | undefined;
  renderToString(h(() => { el = root(h(CheckCard, { result, travel: null, onView: () => {}, ...extra })); return null; }, null));
  return el!;
}
const select = byAttr('data-check', 'spindle-tool');
const verdict = (el: El) => text(one(el, byAttr('data-check', 'verdict')));
const pick = (el: El, value: string) => (one(el, select).props['onChange'] as (e: unknown) => void)({ currentTarget: { value } });

beforeEach(() => { toolStore.value.value = SEED_TOOLS; activeJobStore.value.value = SEED_JOB; });
afterEach(() => { currentFile.value = null; toolStore.value.value = before; activeJobStore.value.value = null; });

it.each([[NONE, 'Which tool is in the spindle?'], [T0, 'The file does not name a tool.']])('asks in the card, and the answer is kept there', (source, question) => {
  const result = open(source);
  expect(verdict(card(result))).toBe(question);
  const list = one(card(result), select);
  expect(list.props['value']).toBe('');
  expect(all(list, el => el.tag === 'option').map(text)).toEqual(['Choose the tool', ...SEED_TOOLS.map(t => expect.stringMatching(new RegExp('^T' + String(t.number) + ' · ')))]);
  pick(card(result), '1');
  expect(spindleToolChoice.value).toBe(1);
  expect(missingCutter(result)).toBeNull();
  expect(verdict(card(result))).toBe('Tool in the spindle');
  expect(one(card(result), select).props['value']).toBe('1');
  // A second thought is one more pick.
  pick(card(result), '2');
  expect(spindleToolChoice.value).toBe(2);
});

it('has no clearance to show before the tool is known, and one after', () => {
  const result = open(NONE);
  expect(text(card(result))).not.toContain('To spare');
  pick(card(result), '1');
  expect(text(card(result))).toContain('To spare');
});

it('one answer covers every operation without a named tool', () => {
  const result = open('G21 G90\n(Pocket)\nT0 M6\n' + CUT + 'G0 Z5\n(Profile)\nT0 M6\nG0 X1\nG1 X20\nM5\nM30\n');
  pick(card(result), '1');
  expect(advisorOperations.value.operations.every(o => o.tool === null)).toBe(true);
  expect(missingCutter(result)).toBeNull();
});

const SECOND = 'G0 Z5\nM5\nT0 M6\nS12000 M3\nG0 X50\nG1 X60 F150\nM5\nM30\n';

it.each([
  ['another tool was named', 'G21 G90\nT1 M6\n' + CUT + SECOND, false],
  ['a cut with no tool change', 'G21 G90\n' + CUT + SECOND, true],
])('T0 after %s names no tool, and the answer is not used for it (CZ-2)', (_why, source, asks) => {
  const result = open(source);
  const { tools, sourceLines, segments } = result;
  const last = tools.lines[tools.lines.length - 1]! + 3;
  if (asks) pick(card(result), '1');
  expect(missingCutter(result)).toMatchObject({ number: null, label: 'Tool size not known', way: null });
  expect(activeTool(tools, last, SEED_TOOLS, 1)).toMatchObject({ number: null, shape: null });
  expect(carvePlan(tools, sourceLines, segments!, SEED_TOOLS, 1).uncarved).toEqual([expect.stringContaining('names no tool')]);
  // The job's own T0 at that line does not bring it back.
  const line = tools.lines[tools.lines.length - 1]!;
  expect(activeTool(withJobChange(tools, { line, tool: 0 }), last, SEED_TOOLS, 1)).toMatchObject({ number: null, shape: null });
});

it('shows T0 nowhere as a tool', () => {
  const result = open(T0);
  expect(missingCutter(result)).toMatchObject({ number: null, label: 'Tool size not known' });
  expect(text(card(result))).not.toContain('T0');
  expect(text(one(card(result), byAttr('class', 'check-tool')))).toContain('Spindle');
  const { tools, sourceLines, segments } = result;
  expect(activeTool(tools, 5, SEED_TOOLS)).toMatchObject({ number: null, note: 'The tool change at line 2 names no tool: the tool shown is a placeholder.' });
  expect(activeTool(tools, 5, SEED_TOOLS, 1)).toMatchObject({ number: 1, note: null });
  expect(carvePlan(tools, sourceLines, segments!, SEED_TOOLS).uncarved).toEqual([expect.stringContaining('no tool chosen')]);
  expect(carvePlan(tools, sourceLines, segments!, SEED_TOOLS, 1).uncarved).toEqual([]);
});

it('asks nothing where the pick would not be used: a named tool, a change with no T, a running job', () => {
  expect(all(card(open('G21 G90\nT8 M6\n' + CUT + 'M30\n')), select)).toEqual([]);
  const bare = open('G21 G90\nM6\n' + CUT + 'M30\n');
  expect(missingCutter(bare)).toMatchObject({ number: null, label: 'Tool size not known', way: null });
  expect(all(card(bare), select)).toEqual([]);
  const result = open(NONE);
  const job = { hash: result.hash, phase: 'running', report: null, message: null } as never;
  expect(verdict(card(result, { job }))).toBe('Tool size not known');
  expect(all(card(result, { job }), select)).toEqual([]);
});

it('asks again once the picked tool has left the Library', () => {
  const result = open(NONE);
  pick(card(result), '1');
  toolStore.value.value = SEED_TOOLS.filter(t => t.number !== 1);
  expect(one(card(result), select).props['value']).toBe('');
  expect(verdict(card(result))).toBe('Which tool is in the spindle?');
});

it('keeps the finding that stops the file first, and the question under it', () => {
  const result = open(NONE);
  const job = { hash: result.hash, phase: 'blocked', report: { blocked: true, blocks: [{ message: 'Too far.' }] }, message: null } as never;
  const el = card(result, { job });
  expect(verdict(el)).toBe('Too far.');
  expect(text(one(el, byAttr('data-check', 'missing-tool')))).toBe('Which tool is in the spindle?');
  expect(all(el, select)).toHaveLength(1);
});

it('shows in the card what was answered in Analyze', () => {
  const result = open(NONE);
  setOperationField(advisorOperations.value.operations[0]!.id, 'tool', '3');
  expect(one(card(result), select).props['value']).toBe('3');
});

it('opens the tool dialog without leaving Check when the Library is empty', () => {
  toolStore.value.value = [];
  const result = open(NONE);
  const views: string[] = [];
  const row = one(card(result, { onView: v => views.push(v) }), byAttr('data-check', 'verdict'));
  expect(text(row)).toBe('Which tool is in the spindle?Add a tool');
  expect(one(row, byAttr('data-action', 'add-here')).props['aria-haspopup']).toBe('dialog');
  expect(views).toEqual([]);
  expect(all(card(result), select)).toEqual([]);
});
