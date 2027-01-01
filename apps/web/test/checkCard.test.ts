/** Check's rows for a file that names no tool and no operations (bench 201: rows that led nowhere or said nothing). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { scrubRequest } from '../src/workspace/analysisState.ts';
import { spindleToolChoice } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { activeJobStore, fixtureTop, SEED_JOB, type Job } from '../src/workspace/jobModel.ts';
import { SEED_TOOLS } from '../src/workspace/librarySeed.ts';
import { toolStore } from '../src/workspace/libraryStores.ts';
import { SAMPLES } from '../src/workspace/samples.ts';
import { LaterBlocks } from '../src/workspace/views/check/LaterBlocks.tsx';
import { CheckCard } from '../src/workspace/views/check/CheckCard.tsx';
import { SideView } from '../src/workspace/views/check/SideView.tsx';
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
const choose = byAttr('data-check', 'spindle-tool');

it('asks for the tool of a file that names none, where the check is read (more in checkTool.test.ts)', () => {
  expect(spindleToolChoice.value).toBeNull();
  expect(text(one(card(), byAttr('data-check', 'verdict')))).toContain('Which tool is in the spindle?');
});

it('offers no choice while the job runs, or when the file could not be drawn', () => {
  const job = { hash: result.hash, phase: 'running', report: null, message: null };
  expect(all(card({ job: job as never }), choose)).toEqual([]);
  expect(all(card({ result: { ...result, segments: null } }), choose)).toEqual([]);
});

it('passes the board’s speed ranges on to the tool rows', () => {
  const source = new TextEncoder().encode('G21 G90\nT1 M6\nS16000 M3\nG1 X7 F150\nM5\nM30\n');
  const fast = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  const range = { low: 1000, high: 2000 };
  const row = (ranges: NonNullable<Props['ranges']> | null) => text(one(card({ result: fast, ranges }), byAttr('class', 'check-tool'))).replaceAll('\u00a0', ' ');
  expect(row({ cw: range, ccw: range })).toContain('2 000 rpm (file asks 16 000)');
  expect(row(null)).toMatch(/16 000 rpm$/);
});

it('To spare gives a number only for a known cutter', () => {
  const source = new TextEncoder().encode('G21 G90\nT8 M6\nS12000 M3\nG0 X20 Y20\nG1 X30 F150\nM5\nM30\n');
  const file = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  currentFile.value = { name: 'eight.nc', bytes: source, preview: file };
  const spare = () => all(card({ result: file }), byAttr('class', 'check-stat')).map(text).find(t => t.startsWith('To spare'));
  const table = toolStore.value.peek();
  // Without the cutter's size, a number would read as a checked clearance.
  expect(spare()).toBeUndefined();
  toolStore.value.value = [{ ...SEED_TOOLS.find(t => t.tool.geometry.diameter === 6)!, number: 8 }];
  try {
    expect(spare()).toBe('To spare 17.0 mm at the front');
  } finally { toolStore.value.value = table; }
});

it('draws the depth from the stock top while the bed height is not known, and from the board’s zero once it is', () => {
  const cuts = [{ line: 1, tool: null, z: -1 }] as unknown as Parameters<typeof SideView>[0]['cuts'];
  const depth = (job: Job, zeroZ?: number) => one(root(h(SideView, { job, cuts, ...(zeroZ === undefined ? {} : { zeroZ }) })), byAttr('class', 'check-side')).props['aria-label'];
  expect(depth(SEED_JOB)).toBe('Side view, depth to scale. 1 mm');
  // Walk of 2026-12-31: the board's zero against a bed nobody measured drew a cut "0 mm" deep.
  expect(depth(SEED_JOB, 65)).toBe('Side view, depth to scale. 1 mm');
  const { bed, stock } = SEED_JOB.setup;
  const measured: Job = { ...SEED_JOB, setup: { ...SEED_JOB.setup, bed: { ...bed, toMachine: { x: 0, y: 0, z: -80 }, source: { kind: 'measured', note: '', at: '' } } } };
  expect(depth(measured, -80 + fixtureTop(measured) + stock.thickness - 2)).toBe('Side view, depth to scale. 3 mm');
});

it('an empty Operations tab says so', () => {
  const page = (tab: string) => text(root(JobDetails({ result: { ...result, analysis: { ...result.analysis, operations: [] } }, facts: { ...result.facts, operations: [] }, tab, travel: null })));
  expect(page('Operations')).toContain('This file names no operations.');
  expect(page('Details')).not.toContain('names no operations');
});

it('shows a single plain note per kind, pointing to the original line', () => {
  const textFile = 'T1\nG1 X2 F60\nT2\nG1 X3\nG92 X1\nG10 L2 P1 X6\nG53 G0 Z-5';
  const result = analyseBytes(new TextEncoder().encode(textFile), { dialect: 'tinyg-en', mode: 'full' }).result;
  const ui = card({ result });
  expect(text(ui)).toContain('No stop for the new tool (T2, line 3)');
  expect(text(ui)).toContain('Moves its zero (G92, line 5)');
  expect(text(ui)).toContain('Changes the saved G54 zero (G10, line 6)');
  expect(text(ui)).not.toContain('machine Z');
  expect(text(ui)).not.toContain('No problems in the file');
});

it('opens the source line, and never invents a stored machine zero', () => {
  const source = new TextEncoder().encode('G21 G90\n(retract)\nG28 Z0');
  const file = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full', firmwareBuild: 450.07 }).result;
  currentFile.value = { name: 'return.nc', bytes: source, preview: file };
  const show = (value: number | null, home = 1) => card({
    result: file, snapshot: {
      classification: { dialectId: 'tinyg-en' }, live: { home, unit: 0, mpo: { z: 1 } }, notices: { homedAxes: ['z'] }, overlays: [],
      values: { g28: { status: value === null ? 1 : 0, value: { z: value ?? 0 } } },
    } as never
  });
  const row = one(show(-0.5), byAttr('data-file-note', 'machine'));
  expect(text(row)).toBe('Goes down to machine Z-12.7 (G28, line 3)');
  (row.props['onClick'] as () => void)();
  expect(scrubRequest.value?.sourceLine).toBe(3);
  scrubRequest.value = null;
  expect(text(show(1))).not.toContain('machine Z');
  // mpo is mm even on an inch board. Half an inch is above the current 1 mm.
  expect(text(show(0.5))).not.toContain('machine Z');
  expect(text(show(0, 0))).toContain('Goes to machine Z0 (G28, line 3)');
  expect(text(show(null))).toContain('Goes to a stored Z (G28, line 3)');
});

it.each([null, 'g2core-edge', 'tinyg-449-stock'])('does not give a fallback verdict for %s', dialectId => {
  const source = new TextEncoder().encode('G21 G90\nG0 X1\n');
  const file = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  const snapshot = { classification: { dialectId }, overlays: [], values: {}, live: {}, notices: {} } as never;
  expect(text(card({ result: file }))).toContain('No problems in the file');
  expect(text(card({ result: file, snapshot }))).not.toContain('No problems in the file');
});

it.each([[449.01, 'unknown'], [450.09, 'flowControl']] as const)('never clears or annotates a file on read-only %s (%s)', (fb, reason) => {
  const snapshot = { identity: { fb }, classification: { dialectId: 'tinyg-en', mode: 'readOnly', reason }, overlays: ['READ_ONLY'], values: {}, live: {}, notices: {} } as never;
  for (const program of ['G21 G90\nG0 X1', 'G92 X5']) {
    const result = analyseBytes(new TextEncoder().encode(program), { dialect: 'tinyg-en', mode: 'full' }).result;
    const output = text(card({ result, snapshot }));
    expect(output).not.toContain('No problems in the file');
    expect(output).not.toContain('Moves its zero');
  }
});

it('reads stored returns in the units of the read, even after switching to inches', () => {
  const source = new TextEncoder().encode('G28 Z0');
  const result = analyseBytes(source, { dialect:'tinyg-en', mode:'full', firmwareBuild:450.07 }).result;
  const ui = card({result, snapshot:{
    classification: { dialectId: 'tinyg-en', mode: 'full' }, live:{home:1,unit:0,mpo:{z:1}},notices:{homedAxes:['z']},overlays:[],
    values:{unit:{status:0,value:1},g28:{status:0,value:{z:-5}}},
  } as never});
  expect(text(ui)).toContain('Goes down to machine Z-5 (G28, line 1)');
});

it('an assumed origin is no evidence that the file leaves zero unchanged', () => {
  const result = analyseBytes(new TextEncoder().encode('G92 X0 Y0\nG1 X1 F60'), { dialect:'tinyg-en', mode:'full' }).result;
  expect(text(card({result}))).toContain('Moves its zero (G92, line 1)');
});

it('shows both warnings as sentences even when notes are folded',()=>{
  const result = analyseBytes(new TextEncoder().encode('G21 G90\nG1 X1 F200\nG53 G0 Z-5'),{dialect:'tinyg-en',mode:'full'}).result;
  const output = text(card({result}));
  expect(output).toContain('a cutting move with the spindle off');
  expect(output).toContain('a rapid move ends below work Z0');
});

it('leads with the rejected source line, retaining the reason and folding later findings', () => {
  const source = new TextEncoder().encode('G21 G90\nG999 X5\nG999 X6\nM30\n');
  const file = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  expect(file.summary.blocked).toBe(true);
  const screen = () => renderToString(h(CheckCard, { result: file, travel: null, onView: () => {} }));
  expect(screen()).toContain('Line 2 stops this file');
  expect(screen()).toContain('G999 X5');
  expect(screen()).toContain('More ·');
});

it('renders only twenty further findings for 2,081 blocks', () => {
  const source = new TextEncoder().encode('G999 X5\n');
  const first = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result.summary.blocks![0]!;
  const blocks = Array.from({length:2081}, (_,i)=>({...first,line:i+1}));
  const html = renderToString(h(LaterBlocks,{blocks}));
  expect(html.match(/<button/g)).toHaveLength(20);
  expect(html).toContain('Line 2 ·');
  expect(html).toContain('Line 21 ·');
  expect(html).not.toContain('Line 22 ·');
  expect(html).toContain('<p>and 2 060 more</p>');
});

it('uses the matching blocked report, including its zero remedy, and ignores another file', () => {
  const file = analyseBytes(new TextEncoder().encode('G21 G90\nG0 Z10\nG999\n'), {dialect:'tinyg-en',mode:'full'}).result;
  const screen = (hash:string) => renderToString(h(CheckCard, {result:file, travel:null, onView:()=>{},
    job:{hash,phase:'blocked',report:{blocked:true,travel:{block:{lowerZero:true}},counts:{block:1},
      blocks:[{line:2,message:'Z zero is too high.'}]}} as never}));
  expect(screen(file.hash)).toContain('Line 2 stops this file');
  expect(screen(file.hash)).toContain('Go to Zero');
  expect(screen('different')).toContain('Line 3 stops this file');
  expect(screen('different')).not.toContain('Go to Zero');
});

it('keeps the warning sign with each warning beneath a refusal', () => {
  const file = analyseBytes(new TextEncoder().encode('G21 G90\nG1 X1 F200\nG0 Z-2\nG999\n'), {dialect:'tinyg-en',mode:'full'}).result;
  const html = renderToString(h(CheckCard,{result:file,travel:null,onView:()=>{}}));
  expect(file.summary.warnings!.length).toBeGreaterThan(0);
  expect(html.match(/class="check-icon"/g)).toHaveLength(file.summary.warnings!.length);
});
