/**
 * The job's file block (spec §7, workspace/views/run/fileBlock.ts): the top "No file open" bar is gone, and the file
 * controls it carried (the picker, the file name, Close job, Save to project) live in step 1, "File".
 */
import { describe, expect, it, vi } from 'vitest';
import { createWorkspaceModel, type WorkspaceModel } from '../src/workspace/model.ts';
import { h, options } from 'preact';
import { renderToString } from 'preact-render-to-string';
import type { PreviewParts } from '../src/preview/PreviewPanel.tsx';
import { SEED_JOB } from '../src/workspace/jobModel.ts';
import { JobFileBlock } from '../src/workspace/views/run/fileBlock.tsx';
import { JobProjectLine } from '../src/workspace/views/run/projectLine.tsx';

function parts(fileName: string | null): PreviewParts {
  const result = fileName === null ? null : { fileLines: 12, facts: { operations: [], tools: [] }, bytes: new Uint8Array(), sourceLines: [], summary: { blocked: false, counts: { warn: 0 } } };
  const state = { ready: true, dialect: 'tinyg', mode: 'auto', status: fileName === null ? 'idle' : 'ready', progress: null, fileName, error: null, result, showRapids: true, scrub: 0, drawing: 'svg' };
  return { state, actions: {}, slots: {}, live: null, scene: null, toolInPath: null, tool: null } as unknown as PreviewParts;
}

const block = (fileName: string | null, step: 'file' | 'stock') => renderToString(h(JobFileBlock, { parts: parts(fileName), model: null, step }));

describe('the job file block', () => {
  it('at step 1 it offers the picker and names no file; no Close job yet', () => {
    const html = block(null, 'file');
    expect(html).toContain('data-job-panel="file"');
    expect(html).toContain('data-region="job"');
    expect(html).not.toMatch(/<section[^>]*\shidden/);
    expect(html).toContain('data-preview="file"');
    expect(html).toMatch(/data-preview="file-name"[^>]*>none</);
    expect(html).toContain('Open a G-code file');
    expect(html).toContain('or drop it here');
    expect(html).toContain('Or try a sample');
    expect(html).toContain('Mounting plate');
    expect(html).not.toContain('data-action="job-close"');
    expect(html).not.toContain('data-action="job-files"');
    expect(html).not.toContain('data-action="job-projects"');
  });

  it('on another step the block is hidden but still holds the picker the viewer prompt clicks', () => {
    const html = block(null, 'stock');
    expect(html).toMatch(/<section[^>]*\shidden/);
    expect(html).toContain('data-preview="file"');
  });

  it('with a file open: the name, its lines, Open another and Close job', () => {
    const html = block('plate.nc', 'file');
    expect(html).toMatch(/data-preview="file-name"[^>]*>plate\.nc</);
    expect(html).toContain('12 file lines');
    expect(html).not.toContain('Run read these from the file.');
    expect(html).toContain('Not in the file');
    expect(html).not.toContain('data-sample');
    expect(html).toContain('Open another');
    expect(html).toContain('data-action="job-close"');
  });

  it('with a file open on another step, the file block stays mounted but hidden', () => {
    const html = block('plate.nc', 'stock');
    expect(html).toMatch(/<section[^>]*\shidden/);
    expect(html).toMatch(/data-preview="file-name"[^>]*>plate\.nc</);
    expect(html).toContain('data-action="job-close"');
    expect(html).toMatch(/<label[^>]*\shidden/);
    expect(html).not.toContain('<h2');
  });
});

describe('the project line', () => {
  const line = (job: typeof SEED_JOB, fileOpen: boolean) => renderToString(h(JobProjectLine, { job, fileOpen, onNote: () => undefined }));

  it('a draft with a file open offers Save to project; without a file it says nothing', () => {
    expect(line(SEED_JOB, true)).toContain('data-action="job-save-to-project"');
    expect(line(SEED_JOB, true)).toContain('data-job="save-target"');
    expect(line(SEED_JOB, false)).toBe('');
  });

  it('a project job names its project and offers no save', () => {
    const html = line({ ...SEED_JOB, projectId: 'proj_1' }, true);
    expect(html).toContain('data-job="project"');
    expect(html).not.toContain('job-save-to-project');
  });
});

it.each(['FAULT', 'UNKNOWN', 'LOST', 'ALARM', 'JOGGING', 'loading', 'failed', 'rechecking', 'no reply'])(
  'Close job clears the inactive file even when unload is refused or unavailable (%s)', async state => {
    const onCancel = vi.fn();
    const job = vi.fn(() => state === 'no reply' ? new Promise(() => {}) : Promise.resolve('The machine is busy.'));
    const snapshot = {
      base: ['ALARM', 'JOGGING'].includes(state) ? state : 'IDLE_UNHOMED',
      overlays: ['FAULT', 'UNKNOWN', 'LOST'].includes(state) ? [state] : [],
      job: { phase: state === 'failed' ? 'failed' : ['loading', 'rechecking'].includes(state) ? 'loading' : 'ready', startedAt: null, endedAt: state === 'rechecking' ? 55 : null },
    };
    const model = { jobStarting: { value: false }, live: { value: { message: { snapshot } } }, actions: { value: { job } } } as unknown as WorkspaceModel;
    const previous = options.vnode;
    const buttons: Array<{ disabled: boolean; onClick: () => void }> = [];
    options.vnode = node => {
      previous?.(node);
      const props = node.props as { children: unknown; 'data-action'?: string; disabled: boolean; onClick: () => void };
      if (props['data-action'] === 'job-close') buttons.push(props);
    };
    try {
      const view = parts('part.nc');
      renderToString(h(JobFileBlock, { model, step: 'file', parts: { ...view, actions: { ...view.actions, onCancel } } }));
      expect(buttons[0]?.disabled).toBe(false);
      buttons[0]?.onClick();
      await Promise.resolve();
      if (state === 'failed' || state === 'rechecking') expect(job).not.toHaveBeenCalled();
      else expect(job).toHaveBeenCalledWith({ op: 'unload' });
      expect(onCancel).toHaveBeenCalledOnce();
    } finally {
      if (previous) options.vnode = previous;
      else delete options.vnode;
    }
  });

it('locks Close while Start is awaiting its first worker snapshot', () => {
  const model = createWorkspaceModel();
  const view = parts('part.nc');
  const props = { model, step: 'file' as const, parts: { ...view, actions: { ...view.actions, onCancel: vi.fn() } } };
  const close = () => renderToString(h(JobFileBlock, props)).match(/<button[^>]*data-action="job-close"[^>]*>/)?.[0];
  expect(close()).not.toContain('disabled');
  model.jobStarting.value = true;
  expect(close()).toContain('disabled');
  model.jobStarting.value = false;
  expect(close()).not.toContain('disabled');
});
