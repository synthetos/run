import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { fileFacts } from '../src/gcode-worker/fileFacts.ts';
import { operationHeadings } from '../src/gcode-worker/headings.ts';
import { lineSpans } from '../src/gcode-worker/lines.ts';
import { JobDetails } from '../src/workspace/views/run/fileDetails.tsx';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { advisorRows } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { SAMPLES } from '../src/workspace/samples.ts';
import { OperationCard } from '../src/workspace/views/analyze/OperationCard.tsx';

it('gives each operation its own spindle tool label target', ({ onTestFinished }) => {
  const before = currentFile.peek();
  onTestFinished(() => { currentFile.value = before; });
  const sample = SAMPLES.find(s => s.id === 'test-square')!;
  const bytes = new TextEncoder().encode(sample.text());
  const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
  currentFile.value = { name: sample.name, bytes, preview };
  const row = advisorRows.value[0]!;
  const html = ['one', 'two'].map((id, i) => renderToString(h(OperationCard, {
    row: { ...row, operation: { ...row.operation, id } }, number: i + 1, material: null, advanced: false, footer: null, onMachine: () => {},
  }))).join('');
  const ids = [...html.matchAll(/<select [^>]*id="([^"]+)"/g)].map(match => match[1]);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  for (const id of ids) expect(html).toMatch(new RegExp(`<label [^>]*for="${id}"`));
});

// First blocks from TinyG/gcode_samples/birthday.nc and mudflap_25in.gcode.
const birthday = '( Made using CamBam - http://www.cambam.co.uk )\r\n( birthday 7/1/2012 2:28:58 PM )\r\n( T0 : 4.0 )\r\nG21 G90 G64 G40\r\nG0 Z3.0\r\n( T0 : 4.0 )\r\nT0 M6\r\n( Engrave1 )';
const mudflap = '(SuperCam Ver 2.2a SPINDLE)\nN1 G20 ( set inches mode - ash )\nN5 G40 G17\nN10 T1 M06';

it.each([
  ['CamBam', birthday, ['Engrave1']],
  ['SuperCam', mudflap, []],
  ['Vectric', 'N100T4M06 (Toolpath:- Rim cut)\nN120T5M6;End Mill (3.175 mm)', ['Rim cut']],
  ['Fusion', '(T1 D=6.35 CR=0)\n(2D Adaptive1)\nT1M6\n(Contour2)', ['2D Adaptive1', 'Contour2']],
  ['Carbide Create', '(stockMin:0)\n(Toolpath: Rim)\n(TOOL/MILL,1)\nT2M6', ['Rim']],
  ['FreeCAD', '(Begin operation: TC: Tool)\n(Begin operation: Outside)\n(Machine units: mm/min)', ['Outside']],
  ['Estlcam', '(No. 1: Drill 1)\n;Change tool: 1/16" ball\nM6', ['Drill 1']],
  ['M6 cutter description', 'T3M6;Drill 5 mm\nT2M6 (Face mill 20 mm)', []],
  ['metadata', '(Begin)\n(TOOL/MILL,1)\nM6T2\n(6 mm drill)\nM6T3\n(12 x 20 stock)\nM6T1\n(End Mill)\nT4M6', []],
])('Check and Analyze agree on %s operation names', (_, source, expected) => {
  const bytes = new TextEncoder().encode(source);
  const headings = operationHeadings(bytes, lineSpans(bytes));
  expect(headings.map(h => h.name)).toEqual(expected);
  expect(fileFacts(bytes).operations).toEqual(headings);
});

it('uses the tool table for unnamed operations and preserves the timing report', () => {
  const parse = (name: string) => analyseBytes(new TextEncoder().encode(
    'G21 G90\nT5M6\n' + name + '\nM3 S12000\nG1 X4 F600\nG1 X8\nM5\nM30'), { dialect: 'tinyg-en', mode: 'full' }).result;
  const plain = parse('(TOOL/MILL,1)');
  const named = parse('(Toolpath: Finish)');
  expect(named.analysis.operations.map(op => op.name)).toEqual(['Finish']);
  expect(named.analysis.operations.map(op => op.seconds)).toEqual(plain.analysis.operations.map(op => op.seconds));
  const html = renderToString(h(JobDetails, { result: plain, facts: plain.facts, tab: 'Operations', travel: null }));
  expect(html).toContain('T5 ·');
  expect(html).not.toContain('TOOL/MILL');
});
