import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, describe, expect, it } from 'vitest';
import { ReportDialog } from '../src/report/ReportDialog.tsx';
import { closeReport, openReport } from '../src/report/state.ts';
import { currentFile } from '../src/workspace/fileBridge.ts';

const render = (): string => renderToString(h(ReportDialog, {
  build: { version: '1.0.0', sha: 'a'.repeat(40) }, model: null, view: 'Run',
}));

afterEach(() => {
  closeReport();
  currentFile.value = null;
});

describe('Report dialog entry points', () => {
  it('starts closed and requires a destination before writing', () => {
    expect(render()).toBe('');
    openReport({ origin: 'menu' });
    const html = render();
    expect(html.match(/data-report-kind="[^"]+"/g)).toEqual(
      ['run', 'firmware', 'question', 'hardware'].map(kind => 'data-report-kind="' + kind + '"'),
    );
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-action="report-next"/);
    expect(html).not.toContain('report-write');
  });

  it.each([
    ['run', 'synthetos/run', 'Open the issue'],
    ['firmware', 'synthetos/TinyG', 'Open the issue'],
    ['question', 'Synthetos forum', 'Open the forum'],
    ['hardware', 'Synthetos forum', 'Open the forum'],
  ] as const)('preselects %s without enabling incomplete submissions', (kind, label, action) => {
    openReport({ origin: 'board', kind });
    const html = render();
    expect(html).toContain(label);
    expect(html).toContain(action);
    expect(html).toMatch(/<button[^>]*disabled[^>]*data-action="report-open"/);
    expect(html).not.toContain('data-report="open"');
    expect(html.match(/<span class="req"> required/g)).toHaveLength(2);
    expect(html).toContain('Add a title and what happened to file it.');
  });

  it('shows the first three excerpt lines without opening the full preview', () => {
    currentFile.value = { name: 'sample.nc', bytes: new TextEncoder().encode('G0 X1\nG1 X2\nG1 X3\nG1 X4') };
    openReport({ origin: 'menu', kind: 'run' });
    const preview = /data-report="first-lines">([^<]+)/.exec(render())?.[1];
    expect(preview).toBe('1  G0 X1\n2  G1 X2\n3  G1 X3');
    openReport({ origin: 'menu', kind: 'question' });
    expect(render()).not.toContain('Opening the link sends');
    expect(render()).toMatch(/value="excerpt" checked/);
  });

  it.each(['run', 'firmware'] as const)('keeps file data out of %s issues until selected', (kind) => {
    currentFile.value = { name: 'example.nc', bytes: new TextEncoder().encode('G0 X0\nG1 X2') };
    openReport({ origin: 'line', line: 2, kind });
    const html = render();
    expect(html).toContain('value="Problem with line 2"');
    expect(html).toContain('Opening the link sends the report to GitHub before you post.');
    expect(html).toContain('Leave the G-code out');
    expect(html).toMatch(/value="omit" checked/);
    expect(html).not.toMatch(/value="excerpt" checked/);
    expect(html).toContain('example.nc');
    expect(html).toContain('2 of 2 lines');
    expect(html).toContain('1  G0 X0');
    expect(html).toContain('2> G1 X2');
    expect(html).not.toMatch(/value="whole" checked/);
    expect(html).toContain('data-report-item="gcode"');
    expect(html).toContain('Pause and Stop job work as always.');
  });
});
