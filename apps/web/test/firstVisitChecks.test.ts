import { readFileSync } from 'node:fs';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { advisorRows, setOperationField } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { SAMPLES, fileFacts } from '../src/workspace/samples.ts';
import { AnalyzeView } from '../src/workspace/views/AnalyzeView.tsx';
import { useAnalysis } from '../src/workspace/views/useAnalysis.ts';
import { jobChecks } from '../src/workspace/views/run/fileDetails.tsx';
import { byAttr, one, root, text } from './tree.ts';

const sample = SAMPLES.find(s => s.id === 'test-square')!;
const bytes = new TextEncoder().encode(sample.text());
const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
afterEach(() => { currentFile.value = null; });

it('counts each source line once when several clean-ups share it', () => {
  const source = readFileSync(new URL('../../../test-fixtures/cam/19-clean-job.nc', import.meta.url));
  const result = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
  const rows = root(h('ul', null, jobChecks(result, fileFacts(source))));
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
  expect(html).not.toContain('File checks found nothing to fix.');
  expect(html).toContain('Choose machine');
});

it('counts source lines with commands before controller splitting', () => {
  const rows = root(h('ul', null, jobChecks(preview, fileFacts(bytes))));
  expect(preview.fileLines).toBeGreaterThan(preview.sourceLines.length);
  expect(text(one(rows, byAttr('data-check', 'lines')))).toContain('Lines with commands' + preview.sourceLines.length);
});

it('scopes the clear result to file checks and surfaces missing cutting inputs beside it', () => {
  currentFile.value = { name: sample.name, bytes, preview };
  const fixes = () => renderToString(h(() => h(AnalyzeView, { analysis: useAnalysis(null) }), null)).split('data-analyze="fixes"')[1]!.split('</section>')[0]!;
  const initial = fixes();
  expect(initial).toContain('File checks found nothing to fix.');
  expect(initial).toContain('Choose machine');
  expect(initial).toContain('Choose tool');
  setOperationField(advisorRows.value[0]!.operation.id, 'tool', '1');
  expect(fixes()).toContain('Choose tool');
  const selected = renderToString(h(() => h(AnalyzeView, { analysis: useAnalysis(null) }), null));
  expect(selected).toContain('Selected tool');
  expect(selected).toContain('The file does not say.');
  expect(fixes()).toContain('Choose machine');
});
