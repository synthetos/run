/** After Home the file of a job that has ended is checked again: the Run step keeps the result meanwhile (ZW-3). */
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import { jobStep } from '../src/workspace/jobWorkflow.ts';
import { JobWorkPanel } from '../src/workspace/views/run/steps.tsx';
import { job, liveModel, snap } from './jobFixtures.ts';

const bytes = new TextEncoder().encode('G21 G90\nG1 X5 F600\nM30\n');
const result = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' }).result;
const parts = { state: { status: 'ready', fileName: 'a.nc', result }, actions: {}, slots: {}, starved: false, tools: {} } as unknown as PreviewParts;
const stops = { onPause: () => {}, onStopJob: () => {} };

function runStep(extra: object): string {
  const { model } = liveModel(snap({ boardModes: { text: 'Absolute, mm' }, job: job({ hash: result.hash, startedAt: 1, endedAt: 1000, ...extra }) }));
  const html = renderToString(h(JobWorkPanel, { parts, model, stops, onView: () => {} }));
  // The Run step with its buttons. The Check step before it is hidden, and says there that the file is checked.
  return html.slice(html.indexOf('data-job-panel="run"'));
}

beforeEach(() => { jobStep.value = 'run'; });
afterEach(() => { jobStep.value = 'file'; });

describe.each(['stopped', 'done', 'failed'] as const)('a job that is %s', (phase) => {
  it('looks the same while its file is checked again', () => {
    const before = runStep({ phase });
    expect(before).toContain('data-action="run-again"');
    expect(runStep({ phase: 'loading', previousEnd: phase }).split('<')).toEqual(before.split('<'));
  });
});

it('a file that is checked for the first time shows no result', () => {
  expect(runStep({ phase: 'loading', startedAt: null, endedAt: null })).not.toContain('data-action="run-again"');
});
