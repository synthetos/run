import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { expect, it, onTestFinished } from 'vitest';
import { currentFile } from '../src/workspace/fileBridge.ts';
import { JobStatus } from '../src/workspace/views/JobStatusCard.ts';
import { job, liveModel, snap } from './jobFixtures.ts';

const changes = [{ line: 2, tool: 1 }, { line: 6, tool: 2 }];
const facts = { toolRuns: [], tools: [1, 2], spindle: [], operations: [{ line: 3, name: 'Pocket' }], toolChanges: changes, programStops: [9] };

function display(extra: Parameters<typeof job>[0]) {
  const before = currentFile.peek();
  onTestFinished(() => { currentFile.value = before; });
  currentFile.value = { preview: { hash: 'h', tools: { lines: [2, 6], tools: [1, 2] } } } as never;
  const { model } = liveModel(snap({ job: job({ hash: 'h', phase: 'running', startedAt: 0,
    total: 10, sent: 5, executing: { n: 4, line: 4 }, ...extra }) }));
  return renderToString(h(JobStatus, { model, facts }));
}

it.each(['draining', 'ending', 'pausing', 'paused'] as const)('keeps the active cut while %s', phase => {
  const html = display({ phase });
  expect(html).toContain('Pocket');
  expect(html).toContain('T1 ·');
  expect(html).toContain('Tool change to T2');
});

it('does not repeat a resumed change while the board still reports the previous cut', () => {
  const toolChange = { line: 6, tool: 2, spindle: 'off' as const, speed: null, mist: false, flood: false, restartsSpindle: false, moved: false };
  const html = display({ toolChange, sent: 8 });
  expect(html).toContain('T2 ·');
  expect(html).toContain('Program stop, line 9');
  expect(html).not.toContain('Tool change to T2');
  expect(html).not.toContain('Pocket');
});

it('does not equate a full send buffer with a finished cut', () => {
  const html = display({ phase: 'stopped', sent: 10, stoppedAt: { n: 4, line: 4 } });
  expect(html).toContain('Stopped at 40%');
  expect(html).toContain('<dt>Commands</dt><dd data-job="lines">4 of 10<');
});

it('uses the first confirmed tool before a position report only when its M6 was sent', () => {
  const report = { ...job().report!, firstTool: { index: 1, tool: 1 }, toolChanges: [2, 6] };
  const waiting = { executing: null, report };
  expect(display({ ...waiting, sent: 1 })).not.toContain('T1 ·');
  const sent = display({ ...waiting, sent: 2 });
  expect(sent).toContain('T1 ·');
  expect(sent).toContain('Tool change to T2');
  expect(sent).not.toContain('Pocket');
});

it('names the queued breakpoint as Next even before the first execution report', () => {
  const stop = { kind: 'breakpoint' as const, line: 5 };
  for (const executing of [null, { n: 3, line: 4 }]) {
    const html = display({ phase: 'draining', stop, executing });
    expect(html).toContain('Breakpoint, line 5');
    expect(html).not.toContain('Tool change to T2');
  }
});
