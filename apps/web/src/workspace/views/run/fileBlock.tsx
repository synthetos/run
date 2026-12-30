/**
 * The job's file, at step 3 "Open & place job" (spec 2026-11-16 §7). The top "No file open" bar that used to carry
 * these controls is gone; this block keeps what worked: the file's name and lines, the picker (which the viewer's
 * "Open a file" prompt clicks by its `data-preview="file"`), Close job, and Save to project for a draft. It stays in
 * the tree on every step, hidden while no file is open, so the picker is always there to click. Once a file is open
 * the file's name, its project line and Close job stay in view on every step (a job finished at step 5 is closed
 * there, as it was from the old bar); the heading and the picker wait for step 3.
 */
import { h, type ComponentChild } from 'preact';
import { useState, type Dispatch, type StateUpdater } from 'preact/hooks';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { type PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { on, type PreviewViewActions, type PreviewViewState } from '../../../preview/PreviewView.tsx';
import { ContextHelp } from '../../../shell/ContextHelp.tsx';
import { closeJob, closingPreviews, pendingUnloads, executionLock, pendingOpen, reopening } from '../../fileBridge.ts';
import { Icon } from '../../icons.ts';
import { activeJob } from '../../jobModel.ts';
import { jobUi } from '../../jobUi.ts';
import { jobStep, type JobStep } from '../../jobWorkflow.ts';
import { type WorkspaceModel } from '../../model.ts';
import { num } from '../../status.ts';
import { openFrom } from '../openRunFile.ts';
import { JobProjectLine } from './projectLine.tsx';

type Note = Dispatch<StateUpdater<string | null>>;

export function JobFileBlock({ parts, model, step }: { readonly parts: PreviewParts; readonly model: WorkspaceModel | null; readonly step: JobStep }): ComponentChild {
  const { state, actions } = parts;
  const loading = state.status === 'loading';
  const locked = jobUi(model?.live.value ?? null).active || model?.jobStarting.value === true;
  const disabled = !state.ready || loading || locked;
  const result = state.status === 'ready' ? state.result : null;
  const [note, setNote] = useState<string | null>(null);
  const here = step === 'place';
  const open = state.fileName !== null;
  return h(
    'section',
    { class: 'job-file-block', hidden: !here && !open && note === null, 'data-job-panel': 'file', 'data-region': 'job' },
    here ? h('h2', null, 'File') : null,
    fileLine({ state, loading, result }),
    h(
      'div',
      { class: 'job-file-actions' },
      picker({ actions, disabled, result, setNote, hidden: !here }),
      open ? closeButton({ actions, locked, setNote, model }, result) : null,
      executionLock.value === null ? null : h(ContextHelp, { id: 'job-file-lock-help', label: 'Why closing or replacing the job is unavailable' }, `${executionLock.value} Stop the current job before closing it or opening another file.`),
    ),
    h(JobProjectLine, { job: activeJob.value, fileOpen: result !== null, onNote: setNote }),
    note === null ? null : h('p', { class: 'fine tone-warn', role: 'status', 'data-job': 'note' }, note),
  );
}

function fileLine({ state, loading, result }: { readonly state: PreviewViewState; readonly loading: boolean; readonly result: PreviewResult | null }): ComponentChild {
  const open = state.fileName !== null;
  return h(
    'p',
    { class: 'job-file-line' },
    h('span', { class: open ? 'mono' : 'sr-only', 'data-preview': 'file-name' }, state.fileName ?? 'none'),
    !open
      ? (loading ? 'Checking the file…' : reopening.value || pendingOpen.value !== null ? 'Opening the file…' : 'Open a G-code file, or a sample from the drawing.')
      : result === null ? (loading ? ' · checking…' : '') : ` · ${num(result.fileLines)} file lines`,
  );
}

interface PickerProps {
  readonly actions: PreviewViewActions;
  readonly disabled: boolean;
  readonly result: PreviewResult | null;
  readonly setNote: Note;
  /** Off step 3 the picker is hidden but kept, so the viewer's prompt can still click its input. */
  readonly hidden: boolean;
}

function picker({ actions, disabled, result, setNote, hidden }: PickerProps): ComponentChild {
  return h(
    'label',
    { class: `file-button${disabled ? ' is-disabled' : ''}`, hidden },
    h('input', {
      type: 'file',
      accept: '.nc,.gcode,.ngc,.tap,.txt,.cnc,text/plain',
      disabled,
      'data-preview': 'file',
      ...on('onChange', actions.onFile, () => (e: Event) => {
        const input = e.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (file !== undefined) openFrom(file, { kind: 'picker' }, setNote);
        input.value = '';
      }),
    }),
    Icon('upload', 15),
    result === null ? 'Open a file' : 'Open another',
  );
}

async function unloadCheck(model: WorkspaceModel | null): Promise<string | null> {
  // Keep the receipt from a finished run.
  if (!model) return null;
  const { snapshot, job } = jobUi(model.live.value);
  if (!snapshot || !job || job.endedAt != null || !['loading', 'ready', 'blocked'].includes(job.phase)) return null;
  const pending = { epoch: snapshot.epoch, id: job.id, hash: job.hash };
  pendingUnloads.set(model, pending);
  const answer = await model.actions.value?.job?.({ op: 'unload' });
  if (answer === null && pendingUnloads.get(model) === pending) pendingUnloads.delete(model);
  return answer ?? null;
}

function closeButton({ actions, locked, setNote, model }: { readonly model: WorkspaceModel | null; readonly actions: PreviewViewActions; readonly locked: boolean; readonly setNote: Note }, preview: PreviewResult | null): ComponentChild {
  return h('button', {
    type: 'button', class: 'small', 'data-action': 'job-close', disabled: locked || actions.onCancel === undefined, onClick: () => {
      if (model?.jobStarting.value || (preview && closingPreviews.has(preview))) return;
      if (preview) closingPreviews.add(preview);
      let closed = false;
      try {
        const result = closeJob();
        if (!result.ok) return setNote(result.reason);
        // Close is local. A refused or unanswered worker unload must not trap the file.
        void unloadCheck(model).catch(() => null);
        closed = true;
        actions.onCancel?.();
        setNote(null);
        jobStep.value = 'machine';
      } finally {
        if (!closed && preview) closingPreviews.delete(preview);
      }
    },
  }, 'Close job');
}
