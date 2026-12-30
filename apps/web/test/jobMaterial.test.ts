import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { JobSetupPanel } from '../src/workspace/views/SetupView.tsx';
import { OperationsCard } from '../src/workspace/views/analyze/OperationsCard.tsx';
import { material } from '../src/workspace/library.ts';
import { SEED_JOB } from '../src/workspace/jobModel.ts';

it('keeps material reference notes out of setup and cutting advice', () => {
  const stock = material(SEED_JOB.setup.stock.materialRef.id)!;
  expect(stock.safety.length).toBeGreaterThan(0);
  const setup = renderToString(h(JobSetupPanel, { step: 'stock', locked: false, onView: () => {} }));
  const advice = renderToString(h(OperationsCard, { rows: [], stock, problem: null, advanced: false }));
  for (const note of stock.safety) expect(setup + advice).not.toContain(note.text);
});
