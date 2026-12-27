import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { advisorRows } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { SAMPLES } from '../src/workspace/samples.ts';
import { OperationsCard } from '../src/workspace/views/analyze/OperationsCard.tsx';

it('gives each operation its own spindle tool label target', ({ onTestFinished }) => {
  const before = currentFile.peek();
  onTestFinished(() => { currentFile.value = before; });
  const sample = SAMPLES.find(s => s.id === 'test-square')!;
  const bytes = new TextEncoder().encode(sample.text());
  const preview = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
  currentFile.value = { name: sample.name, bytes, preview };
  const row = advisorRows.value[0]!;
  const rows = ['one', 'two'].map(id => ({ ...row, operation: { ...row.operation, id } }));
  const html = renderToString(h(OperationsCard, { rows, stock: null, problem: null, advanced: false }));
  const ids = [...html.matchAll(/<select [^>]*id="([^"]+)"/g)].map(match => match[1]);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  for (const id of ids) expect(html).toContain(`<label for="${id}">`);
});
