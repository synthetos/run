import { unitsReady } from '../../../gcode-worker/fileUnits.ts';
import { batch } from '@preact/signals';
import { type ComponentChild } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { storageReady } from '../../../memberScope.ts';
import { type PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { fillDraftStock } from '../../draftStock.ts';
import { activeJob, setActiveJob, type Job } from '../../jobModel.ts';
import { executionLock, previewRead, currentFile, currentPreview, pendingOpen, reopenActiveJob } from '../../fileBridge.ts';


/**
 * Publishes the open file for a report's excerpt and its path for the Setup view's scene
 * (workspace/fileBridge.ts), loads the file the job opener resolved, and reopens the active job's file
 * once after a reload. Renders nothing.
 */
export function RunBridge({ parts }: { readonly parts: PreviewParts }): ComponentChild {
  const draft = useRef<Job | null>(null);
  const { state, actions } = parts;
  const result = state.status === 'ready' && unitsReady(state.result) ? state.result : null;
  useEffect(() => {
    const job = draft.current;
    if (result && job && job.file?.name === state.fileName && activeJob.peek() === job && executionLock.peek() === null) {
      draft.current = null;
      const filled = fillDraftStock(job, result.facts.stock ?? null);
      if (filled !== job) setActiveJob(filled);
    }
    batch(() => {
      previewRead.value = state.status === 'loading' ? { loading: true }
        : state.status === 'error' ? { loading: false, error: state.error ?? 'The preview failed.' } : null;
      currentFile.value = result === null || state.fileName === null ? null : { name: state.fileName, bytes: result.bytes, preview: result, estimate: parts.estimate };
      currentPreview.value = result === null || state.fileName === null ? null : { name: state.fileName, segments: result.segments, bounds: result.summary.bounds };
    });
  }, [result, state.fileName, state.status, state.error]);
  const pending = pendingOpen.value;
  const onFile = actions.onFile;
  useEffect(() => {
    if (pending === null || !state.ready || onFile === undefined) return;
    pendingOpen.value = null;
    draft.current = pending.fresh ? pending.job : null;
    onFile(pending.file);
  }, [pending, state.ready, onFile]);
  const loaded = storageReady.value;
  useEffect(() => {
    if (!loaded || !state.ready || onFile === undefined) return;
    void reopenActiveJob();
  }, [loaded, state.ready, onFile === undefined]);
  return null;
}
