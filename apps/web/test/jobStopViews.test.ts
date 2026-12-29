import { stripStatus } from '../src/workspace/status.ts';
import { toolStore } from '../src/workspace/library.ts';
import { view } from './jobFixtures.ts';
import { captureRun, runTools, stripMachine } from '../src/workspace/run/reviewedRun.ts';
import { expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { JobStopCard } from '../src/workspace/views/JobViews.ts';
import { job, liveModel, snap } from './jobFixtures.ts';

it.each([['breakpoint', 'W43'], ['programStop', 'W17']] as const)('keeps the %s warning and disables Stop without a handler', (phase, warning) => {
  const { model, job: send } = liveModel(snap({ job: job({ phase, message: 'Stopped here' }) }));
  const html = renderToString(h(JobStopCard, { model }));
  expect(html).toContain(`data-safety="${warning}"`);
  expect(html).toContain('data-action="job-resume"');
  expect(html).toMatch(/data-machine-control="job-stop" disabled/);
  expect(html.includes('Stopped here')).toBe(phase === 'breakpoint');
  expect(send).not.toHaveBeenCalled();
});

it('requires stop details and never infers a reported tool or a stopped spindle', () => {
  const phase = 'toolChange';
  const toolChange = { line: 5, tool: null, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false };
  const { model } = liveModel(snap({ job: job({ phase, toolChange }), live: { pos: {}, mpo: {} } }));
  const html = renderToString(h(JobStopCard, { model }));
  expect(html).toContain('Not reported');
  expect(html).toContain('the next tool');
  expect(html).toContain('wait until it has stopped');
  expect(html).not.toContain('tool-zero-z');
  expect(renderToString(h(JobStopCard, { model, onZeroZ: () => {} }))).toContain('tool-zero-z');
  for (const missing of ['refused', 'toolChange'] as const) {
    const empty = liveModel(snap({ job: job({ phase: missing }) }));
    expect(renderToString(h(JobStopCard, { model: empty.model }))).toBe('');
  }
});

it('keeps the reviewed cutter during a tool stop even after Library replacement', () => {
  const toolChange = { line: 5, tool: 1, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false };
  const { model } = liveModel(snap({ job: job({ phase: 'toolChange', startedAt: 3, toolChange }) }));
  const table = toolStore.value.value;
  try {
    captureRun(model, table, null);
    toolStore.set([]);
    expect(renderToString(h(JobStopCard, { model }))).toContain('(3.175 mm)');
    model.live.value = view(snap({ job: job({ phase: 'done', endedAt: 5 }) }));
    expect(runTools.value).toEqual([]);
  } finally { toolStore.set(table); }
});

it('keeps the job’s bound machine in the strip until it ends', () => {
  const { model } = liveModel(snap({ job: job({ phase: 'paused', startedAt: 1 }) }));
  captureRun(model, [], { id: 'bench', name: 'Bench', revision: 2 });
  expect(stripMachine.value.name).toBe('Bench');
  model.live.value = view(snap({ job: job({ phase: 'done', endedAt: 5 }) }));
  expect(stripMachine.value.name).not.toBe('Bench');
});

it('the strip names a tool change before the first executing line report', () => {
  const toolChange = { line: 5, tool: 1, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false };
  const s = snap({ base: 'PROGRAM_PAUSED', job: job({ phase: 'toolChange', toolChange, executing: null, acked: 1 }) });
  const strip = stripStatus(view(s), null);
  expect(strip.title).toBe('Tool change');
  expect(strip.readouts.find(r => r.label === 'Job')?.value).toBe('Tool change at line 5');
});
