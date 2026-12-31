/** Check's rows for a file that names no tool and no operations (bench 201: rows that led nowhere or said nothing). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { spindleToolChoice } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, SEED_JOB, type Job } from '../src/workspace/jobModel.ts';
import { SAMPLES } from '../src/workspace/samples.ts';
import { CheckCard } from '../src/workspace/views/check/CheckCard.tsx';
import { JobDetails } from '../src/workspace/views/run/fileDetails.tsx';
import { all, byAttr, one, root, text, type El } from './tree.ts';

const bytes = new TextEncoder().encode(SAMPLES.find(s => s.id === 'test-square')!.text());
const result = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
type Props = Parameters<typeof CheckCard>[0];

let before: Job | null;
beforeEach(() => {
  before = activeJobStore.value.peek();
  activeJobStore.value.value = SEED_JOB;
  currentFile.value = { name: 'test-square.nc', bytes, preview: result };
});
afterEach(() => { activeJobStore.value.value = before; currentFile.value = null; });

function card(props: Partial<Props> = {}): El {
  let el: El | undefined;
  renderToString(h(() => { el = root(h(CheckCard, { result, travel: null, onView: () => {}, ...props })); return null; }, null));
  return el!;
}
const choose = byAttr('data-action', 'choose-tool');

it('"Tool size not known" has a way forward: the tool question in Analyze', () => {
  expect(spindleToolChoice.value).toBeNull();
  const views: string[] = [];
  const row = one(card({ onView: v => views.push(v) }), byAttr('data-check', 'verdict'));
  expect(text(row)).toContain('Tool size not known');
  const button = one(row, choose);
  expect(text(button)).toBe('Choose the tool');
  (button.props['onClick'] as () => void)();
  expect(views).toEqual(['analyze']);
});

it('offers no choice while the job runs, or when the file could not be drawn', () => {
  const job = { hash: result.hash, phase: 'running', report: null, message: null };
  expect(all(card({ job: job as never }), choose)).toEqual([]);
  expect(all(card({ result: { ...result, segments: null } }), choose)).toEqual([]);
});

it('To spare says the number, and that it is measured to the tool’s centre', () => {
  const stat = all(card(), byAttr('class', 'check-stat')).map(text).find(t => t.startsWith('To spare'));
  expect(stat).toMatch(/^To spareto the tool’s centre-?\d+\.\d mm (at the (left|right|front|back)|each side)$/);
});

it('an empty Operations tab says so', () => {
  const page = (tab: string) => text(root(JobDetails({ result: { ...result, analysis: { ...result.analysis, operations: [] } }, facts: { ...result.facts, operations: [] }, tab, travel: null })));
  expect(page('Operations')).toContain('This file names no operations.');
  expect(page('Details')).not.toContain('names no operations');
});
