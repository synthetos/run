/** Keep the picker mounted across steps. Only File shows the card and its controls. */
import { unitsReady } from '../../../gcode-worker/fileUnits.ts';
import { UnitButtons } from './UnitChoice.tsx';
import { FileCard, FileReadout } from './fileReadout.tsx';
import { MoreRow } from './MoreRow.tsx';
import { sampleFile, SAMPLES } from '../../samples.ts';
import { h, type ComponentChild } from 'preact';
import { useLayoutEffect, useRef, useState, type Dispatch, type StateUpdater } from 'preact/hooks';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { type PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { on, type PreviewViewActions, type PreviewViewState } from '../../../preview/PreviewView.tsx';
import { ContextHelp } from '../../../shell/ContextHelp.tsx';
import { closeJob, closingPreviews, pendingUnloads, executionLock, pendingOpen, reopening } from '../../fileBridge.ts';
import { Icon } from '../../icons.ts';
import { activeJob } from '../../jobModel.ts';
import { jobUi } from '../../jobUi.ts';
import { uiLevel, jobStep, type JobStep } from '../../jobWorkflow.ts';
import { type WorkspaceModel } from '../../model.ts';
import { num } from '../../status.ts';
import { openFrom } from '../openRunFile.ts';
import { JobProjectLine } from './projectLine.tsx';

type Note = Dispatch<StateUpdater<string | null>>;

function fileState(state: PreviewViewState, model: WorkspaceModel | null, step: JobStep) {
  const loading = state.status === 'loading';
  const locked = jobUi(model?.live.value ?? null).active || model?.jobStarting.value === true;
  const disabled = !state.ready || loading || locked;
  const result = state.status === 'ready' ? state.result : null;
  const here = step === 'file';
  const open = state.fileName !== null;
  const busy = here && (loading || opening());
  return { loading, locked, disabled, result, here, open, busy, empty: here && !open && !busy };
}

export function JobFileBlock({ parts, model, step }: { readonly parts: PreviewParts; readonly model: WorkspaceModel | null; readonly step: JobStep }): ComponentChild {
  const { state, actions } = parts;
  const { loading, locked, disabled, result, here, open, busy, empty } = fileState(state, model, step);
  const [note, setNote] = useState<string | null>(null);
  const advanced = uiLevel.value.value === 'advanced';
  const focus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!here || !open || state.status === 'error') focus.current = null;
    if (!focus.current || !result?.fileUnits?.choice) return;
    document.querySelector<HTMLElement>(focus.current)?.focus();
    focus.current = null;
  }, [here, open, result, state.status]);
  const choose = picker({ actions, disabled, result, setNote, hidden: !here });
  return h(
    'section',
    { class: 'job-file-block', 'aria-busy': busy ? 'true' : undefined, hidden: !here, 'data-job-panel': 'file', 'data-region': 'job' },
    here && state.fileName && result ? h(FileCard, { name: state.fileName, result }) : fileLine({ state, loading, result }),
    h('div', { class: empty ? 'job-file-drop' : 'job-file-actions' },
      empty ? Icon('upload', 34) : null,
      choose,
      empty ? h('span', null, 'or drop it here') : null,
      open ? closeButton({ actions, locked, setNote, model }, result) : null,
      executionLock.value === null ? null : h(ContextHelp, { id: 'job-file-lock-help', label: 'Why closing or replacing the job is unavailable' }, `${executionLock.value} Stop the current job before closing it or opening another file.`),
    ),
    fileError(state, here),
    empty ? sampleButtons(actions, disabled, setNote) : null,
    readout(here ? result : null, advanced, locked, actions.onUnits && (unit => {
      focus.current = result?.fileUnits?.choice ? '.unit-size button' : '[data-action=job-step-next]';
      actions.onUnits?.(unit);
    })),
    !showProject(result) ? null : projectRow({ advanced, here, fileOpen: result !== null, onNote: setNote }),
    note === null ? null : h('p', { class: 'fine tone-warn', role: 'status', 'data-job': 'note' }, note),
  );
}

function fileError(state: PreviewParts['state'], here: boolean) {
  return here && state.status === 'error' ? h('p', { class: 'warn-text' }, state.error ?? 'The preview failed.') : null;
}

function projectRow({ here, advanced, fileOpen, onNote }: {
  here: boolean; advanced: boolean; fileOpen: boolean; onNote: Note;
}) {
  const job = activeJob.value;
  const project = h(JobProjectLine, { job, fileOpen, onNote });
  if (!fileOpen || advanced || job?.projectId) return project;
  return here ? h(MoreRow, { step: 'file', label: 'save to project' }, project) : null;
}

function sampleButtons(actions: PreviewViewActions, disabled: boolean, setNote: Note) {
  return h('div', { class: 'job-samples' },
    h('span', null, 'Or try a sample'),
    SAMPLES.map(s => h('button', { type: 'button', class: 'small', key: s.id, disabled,
      'data-sample': s.id, ...on('onClick', actions.onFile, () => () => {
        openFrom(sampleFile(s), { kind: 'sample' }, setNote);
      }) }, s.title)));
}

function opening() {
  return reopening.value || pendingOpen.value !== null;
}

function fileLine({ state, loading, result }: { readonly state: PreviewViewState; readonly loading: boolean; readonly result: PreviewResult | null }): ComponentChild {
  const open = state.fileName !== null;
  return h(
    'p',
    { class: 'job-file-line' },
    h('span', { class: open ? 'mono' : 'sr-only', 'data-preview': 'file-name' }, state.fileName ?? 'none'),
    !open
      ? (loading ? 'Checking the file…' : opening() ? 'Opening the file…' : 'Open the G-code file to cut.')
      : result === null ? (loading ? ' · checking…' : '') : ` · ${num(result.fileLines)} file lines`,
  );
}

interface PickerProps {
  readonly actions: PreviewViewActions;
  readonly disabled: boolean;
  readonly result: PreviewResult | null;
  readonly setNote: Note;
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
    result === null ? 'Open a G-code file' : 'Open another',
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
        jobStep.value = 'file';
      } finally {
        if (!closed && preview) closingPreviews.delete(preview);
      }
    },
  }, 'Close');
}

function showProject(result: PreviewResult | null) { return result === null || unitsReady(result); }

function readout(result: PreviewResult | null, advanced: boolean, locked: boolean, choose: PreviewViewActions['onUnits']) {
  if (!result) return null;
  const info = result.fileUnits;
  if (!info || info.choice) return h(FileReadout, { result, advanced, choose: locked ? undefined : choose });
  return !info.ask && choose ? h(UnitButtons, { info, choose }) : null;
}
