import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { advisorRows } from '../src/workspace/advisorState.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { OperationCard } from '../src/workspace/views/analyze/OperationCard.tsx';
import { material } from '../src/workspace/library.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';

it('keeps material reference notes out of setup and cutting advice', ({ onTestFinished }) => {
  const before = currentFile.peek();
  onTestFinished(() => { currentFile.value = before; });
  const bytes = new TextEncoder().encode('G21 G90\nS18000 M3\nG1 X10 F600\nM5\nM30\n');
  currentFile.value = { name: 'job.nc', bytes, preview: analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result };
  const stock = material(SEED_JOB.setup.stock.materialRef.id)!;
  expect(stock.safety.length).toBeGreaterThan(0);
  const setup = renderToString(h(JobSetupPanel, { step: 'stock', locked: false }));
  const advice = renderToString(h(OperationCard, { row: advisorRows.value[0]!, number: 1, material: stock.name, advanced: true, footer: null, onMachine: () => {} }));
  for (const note of stock.safety) expect(setup + advice).not.toContain(note.text);
});
