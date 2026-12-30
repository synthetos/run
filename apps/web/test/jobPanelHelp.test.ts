import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it } from 'vitest';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import { PanelShell } from '../src/workspace/views/run/PanelShell.tsx';
import { MoreRow } from '../src/workspace/views/run/MoreRow.tsx';
import { JobBedEditor, JobSetupPanel } from '../src/workspace/views/SetupView.tsx';

it('keeps setup help on the headings', () => {
  const html = renderToString(h(JobBedEditor, null)) + renderToString(h(JobSetupPanel, { step: 'stock', locked: false }));
  for (const [key, word] of Object.entries({ 'bed-source': 'Bed' })) {
    expect(html).toContain(`aria-label="${word} help" aria-describedby="${key}-help"`);
    expect(html.match(/<h2[\s\S]*?<\/h2>/g)?.join('')).toContain(key + '-help');
  }
});

it('names optional content and counts changed settings while collapsed', () => {
  const row = (changed: number) => renderToString(h(MoreRow, { step: 'stock', label: 'shape', changed }, 'Extra settings'));
  expect(row(0)).toContain('More · shape');
  expect(row(0)).not.toContain('0 changed');
  expect(row(1)).toContain('1 changed');
  expect(row(2)).toContain('2 changed');
});

it('keeps the offset and clamp cautions in the single Zero heading', () => {
  const initial = jobStep.peek();
  try {
    jobStep.value = 'zero';
    const html = renderToString(h(PanelShell, { active: false }, h(JobSetupPanel, { step: 'zero', locked: false })));
    expect(html).toContain('<h2>Zero</h2>');
    expect(html.split('data-job-panel="zero"')[1]).not.toContain('<h2');
    expect(html).toContain('aria-describedby="panel-help-zero"');
    expect(html).toContain('Set the same point on the machine: jog there and press Zero. Run then uses the board’s zero for this job.');
    expect(html).toContain('data-place="clamps"');
  } finally {
    jobStep.value = initial;
  }
});
