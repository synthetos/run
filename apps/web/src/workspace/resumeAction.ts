/**
 * Resume, as the machine strip offers it: `~` for a hold of this session's motion (SAFETY §4.5b), or the job's own
 * Resume for a job of this session that is paused or at a program stop (§4.4a). Null when neither applies. Shared by the strip and a typed `~`
 * in the terminal (H91), so both press the same handler.
 */
import type { LiveActions, LiveView, WorkspaceModel } from './model.ts';

export function resumeAction(model: WorkspaceModel | null | undefined): (() => void) | null {
  const view = model?.live.value ?? null;
  const actions = model?.actions.value ?? null;
  const snapshot = view?.message?.snapshot ?? null;
  return resumeFor(snapshot, actions);
}

function resumeFor(snapshot: NonNullable<LiveView['message']>['snapshot'] | null, actions: LiveActions | null): (() => void) | null {
  if (snapshot?.overlays.includes('FAULT')) return null;
  if (snapshot?.motion?.held === true && actions?.motion !== undefined) return () => void actions.motion?.({ op: 'resume' });
  const phase = snapshot?.job?.phase;
  if ((phase === 'paused' || phase === 'programStop') && actions?.job !== undefined) return () => void actions.job?.({ op: 'resume', skip: false, spindleRestart: false });
  return null;
}
