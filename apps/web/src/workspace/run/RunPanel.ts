/**
 * The Run step (owner, 2026-11-09: "the ugliest cnc page I have ever seen: text everywhere, check boxes everywhere,
 * warnings everywhere"). One "Ready to start?" list (readyModel.ts), at most one tick for the confirmations that apply,
 * and Start job, the only primary button, enabled the moment nothing blocks. A blocker says the action that clears
 * it, as a button. What Start must still ask comes as one modal: the travel question (C40/C41) with the
 * start confirmation (C30) under it, or C30 alone when only another check needs an answer. The explanations go to the Notes tab (notes/notes.ts).
 *
 * The file goes to the worker to be checked with this board, and Start sends every confirmation the session requires
 * (unhomed, work zero, spindle, travel); the session decides again (SAFETY §4.4a, H73).
 */
import { useEffect } from 'preact/hooks';
import { screenLock } from '../../machine-worker/wakeLock.ts';
import type { ComponentChild } from 'preact';
import type { PreviewParts } from '../../preview/PreviewPanel.tsx';
import type { WorkspaceModel } from '../model.ts';
import { useRunPanelState } from './runPanelState.ts';
import { useRunWarnings } from './RunWarnings.ts';
import { useStartJob } from './startJob.ts';
import { runActions, runDialogs } from './RunActions.tsx';

export function RunPanel({ parts, model, onView, receipt }: { receipt?: boolean; readonly parts: PreviewParts; readonly model: WorkspaceModel | null; readonly onView?: (view: 'analyze' | 'tools') => void }): ComponentChild {
  const panel = useRunPanelState(parts, model);
  const interrupted = panel.s?.overlays.some(o => o === 'FAULT' || o === 'LOST');
  const review = !interrupted && panel.ui.connected && panel.ui.enabled && panel.job !== null && ['ready', 'done', 'stopped', 'failed'].includes(panel.job.phase) && !panel.ready.blocked;
  useEffect(() => {
    if (review) void screenLock.arm();
    return () => screenLock.disarm();
  }, [review, panel.key, panel.job?.endedAt]);
  useRunWarnings(panel);
  const start = useStartJob(panel);
  return receipt ? runDialogs({ ...panel, start }) : runActions({ ...panel, start }, onView);
}
