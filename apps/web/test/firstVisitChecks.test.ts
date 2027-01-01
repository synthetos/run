import { missingCutter } from '../src/workspace/views/check/verdict.ts';
import { stepValues } from '../src/workspace/views/run/stepValues.ts';
import { toolStore } from '../src/workspace/libraryStores.ts';
import { readFileSync } from 'node:fs';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { advisorRows, setOperationField } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { SAMPLES, fileFacts } from '../src/workspace/samples.ts';
import { AnalyzeView } from '../src/workspace/views/AnalyzeView.tsx';
import { useAnalysis } from '../src/workspace/views/useAnalysis.ts';
import { all } from './tree.ts';
import { JobDetails, jobChecks } from '../src/workspace/views/run/fileDetails.tsx';
import { byAttr, one, root, text } from './tree.ts';

const sample = SAMPLES.find(s => s.id === 'test-square')!;
const bytes = new TextEncoder().encode(sample.text());
const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
beforeEach(() => { toolStore.value.value = SEED_TOOLS; });
afterEach(() => { currentFile.value = null; });

it('counts each source line once when several clean-ups share it', () => {
  const source = readFileSync(new URL('../../../test-fixtures/cam/19-clean-job.nc', import.meta.url));
  const result = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  const rows = root(JobDetails({ result: result, facts: fileFacts(source), tab: 'Details', travel: null }));
  expect(result.fileLines).toBe(17);
  expect(text(one(rows, byAttr('data-check', 'routine')))).toContain('17 lines');
});

it('withholds the all-clear while Check lists a warning without a blocker', () => {
  const source = new TextEncoder().encode('G21 G90 G17\nG1 X4 F600\nM5\nM30\n');
  const result = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  expect(result.summary.counts.warn).toBeGreaterThan(0);
  expect(result.summary.blocked).toBe(false);
  currentFile.value = { name: 'warning.nc', bytes: source, preview: result };
  const html = renderToString(h(() => h(AnalyzeView, { analysis: useAnalysis(null) }), null));
  expect(html).not.toContain('Nothing to fix in the file');
  expect(html).toContain('1 warning');
  expect(html).toContain('Needed first');
});

it('counts source lines with commands before controller splitting', () => {
  const rows = root(JobDetails({ result: preview, facts: fileFacts(bytes), tab: 'Details', travel: null }));
  expect(preview.fileLines).toBeGreaterThan(preview.sourceLines.length);
  expect(text(one(rows, byAttr('data-check', 'lines')))).toContain(preview.fileLines+' · '+preview.sourceLines.length+' to send');
});

it('scopes the clear result to file checks and surfaces missing cutting inputs beside it', () => {
  currentFile.value = { name: sample.name, bytes, preview };
  const page = () => renderToString(h(() => h(AnalyzeView, { analysis: useAnalysis(null) }), null));
  const initial = page();
  expect(initial).toContain('Nothing to fix in the file');
  expect(initial).toContain('Needed first');
  expect(initial).toContain('Which tool is in the spindle?');
  expect(initial).toContain('The file does not name it.');
  expect(missingCutter(preview)).toMatchObject({ number: null });
  setOperationField(advisorRows.value[0]!.operation.id, 'tool', '1');
  expect(missingCutter(preview)).toBeNull();
  expect(page()).not.toContain('Which tool is in the spindle?');
  expect(page()).toContain('Needed first');
});

it('Check keeps each mounting plate speed with its tool in file order', () => {
  const source = new TextEncoder().encode(SAMPLES.find(s => s.id === 'mounting-plate')!.text());
  const result = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  const rows = root(h('ul', null, jobChecks(result, fileFacts(source))));
  const tools = all(rows, byAttr('class','check-tool')).map(text);
  expect(tools).toEqual([expect.stringMatching(/^T5.*drill.*10 000 rpm$/), expect.stringMatching(/^T1.*18 000 rpm$/)]);
});

it.each([
  ['T5 M6 S10000\nT1\nS9000\nM6\nS18000', 'T5 · 10 000, 9 000 rpm\nT1 · 18 000 rpm'],
  ['S8000\nT2 M6\nT4 M6 S6000\nT2 M6 S5000', 'Spindle · 8 000 rpm\nT2\nT4 · 6 000 rpm\nT2 · 5 000 rpm'],
  ['T2 S4500\n(S8000)\nT4 S6200', 'T2 · 4 500 rpm\nT4 · 6 200 rpm'],
  ['M3 S16000', 'Spindle · 16 000 rpm'],
])('Check separates programmed speeds by tool for %s', (code, expected) => {
  const facts = fileFacts(new TextEncoder().encode(code));
  const rows = root(h('ul', null, jobChecks(preview, facts)));
  const tools = all(rows, byAttr('class','check-tool')).map(text);
  const wanted = expected.split('\n');
  expect(tools).toHaveLength(wanted.length);
  wanted.forEach((line,i) => {
    const [tool, rpm] = line.split(' · ');
    expect(tools[i]?.startsWith(tool!)).toBe(true);
    expect(tools[i]?.endsWith(rpm ?? '')).toBe(true);
    if (!rpm) expect(tools[i]).not.toContain('rpm');
  });
});

it('keeps a file block above the placement warning when both apply', () => {
  const blocked = { ...preview, summary: { ...preview.summary, blocked: true } };
  const warning = 'The cut goes past all four edges.';
  const rows = root(h('ul', null, jobChecks(blocked, fileFacts(bytes), warning)));
  expect(text(one(rows, byAttr('data-check', 'verdict')))).toContain('Blocked:');
  expect(text(one(rows, byAttr('data-check', 'stock')))).toBe(warning);
});

it('tracks the lowest cutting Z of each operation in file order and ignores traverses', () => {
  const source = new TextEncoder().encode('G21 G90 G17\nT5 M6\nG0 Z10\nG1 Z-1.2 F200\nG0 Z8\nT1 M6\nG1 Z-7.35 F100\nG0 Z-12\nM30\n');
  const result = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  expect(result.facts.depths?.map(cut => [cut.tool, Number(cut.z.toFixed(2))])).toEqual([[5,-1.2],[1,-7.35]]);
});

it('Check names the speed the board will run at when the file asks for more (bench 201, P1-6)', () => {
  const source = new TextEncoder().encode('G21 G90\nT1 M6\nS16000 M3\nG1 X7 F150\nT2 M6\nS1500\nG1 X9\nM5\nM30\n');
  const result = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  const range = { low: 1000, high: 2000 };
  const speeds = (ranges: { cw: typeof range; ccw: typeof range } | null) => all(root(h('ul', null, jobChecks(result, result.facts, null, { ranges }))), byAttr('class', 'check-tool')).map(row => text(row).replaceAll('\u00a0', ' '));
  expect(speeds({ cw: range, ccw: range })).toEqual([expect.stringContaining('2 000 rpm (file asks 16 000)'), expect.stringMatching(/1 500 rpm$/)]);
  expect(speeds(null)[0]).toMatch(/16 000 rpm$/);
});

it('withdraws the local all-clear while the board check is pending or interrupted', () => {
  const facts = fileFacts(bytes);
  const verdict = (phase: 'blocked' | 'loading', hash = preview.hash) => {
    const job = { phase, hash, report: null, message: 'The file could not be checked: the check was interrupted.' };
    return text(root(h('ul', null, jobChecks(preview, facts, null, { job: job as never }))));
  };
  expect(verdict('blocked')).toContain('check was interrupted');
  expect(verdict('blocked')).not.toContain('File check passed');
  expect(verdict('loading')).toContain('Checking with this board');
  expect(verdict('blocked', 'another')).not.toContain('interrupted');
});

it('T8 deletion withdraws the pass, and a pass requires this file’s completed board report', () => {
  const source = new TextEncoder().encode('G21 G90\nT8 M6\nS12000 M3\nG0 Z5\nG1 X7 F150\nM5\nM30\n');
  const result = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  const ready = { hash: result.hash, phase: 'ready', report: { blocked: false } };
  const verdict = (job: unknown) => text(root(h('ul', null, jobChecks(result, result.facts, null, { job: job as never }))));
  const table = toolStore.value.value;
  try {
    toolStore.value.value = [...table, { ...table[0]!, number: 8 }];
    expect(verdict(null)).toContain('No problems in the file');
    expect(verdict({ ...ready, hash: 'old' })).toContain('No problems in the file');
    expect(verdict({ ...ready, report: null })).not.toContain('File check passed');
    expect(verdict(ready)).not.toContain('File check passed');
    const step = (report: boolean, current: 'run' | 'zero') => stepValues(
      { state: { status: 'ready', result } } as never,
      { live: { value: { message: { snapshot: { base: 'IDLE_HOMED', positionCount: { start: null }, job: report ? ready : { ...ready, report: null } } } } } } as never,
      current).steps[3];
    expect(step(true, 'zero')?.state).toBe('done');
    expect(step(false, 'run')?.state).toBe('todo');
    expect(step(true, 'run')?.state).toBe('done');
    const absent = { ...result, segments: null };
    const labels = text(root(h('ul', null, jobChecks(absent, result.facts, null, { job: ready as never }))));
    expect(labels).not.toContain('File check passed');
    toolStore.value.value = table.filter(t => t.number !== 8);
    expect(step(true, 'run')).toMatchObject({ state: 'needs', value: 'T8 is not in the Library' });
    expect(verdict(ready)).toContain('T8 is not in the Library');
    expect(verdict(null)).not.toContain('No problems in the file');
    expect(verdict(ready)).not.toContain('File check passed');
  } finally { toolStore.value.value = table; }
});
