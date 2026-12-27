/** The dock's Live job tab: what the status reports say now, the feed of the last 60 s, and the job's events. */
import { h, type ComponentChild } from 'preact';
import { Dro } from '../../../machine-ui/Dro.tsx';
import { connected, type WorkspaceModel } from '../../model.ts';
import { uiLevel } from '../../jobWorkflow.ts';
import { reportsNotes } from '../../reportsNotice.ts';
import { usePublishNotes } from '../../notes/usePublishNotes.ts';
import type { DockContext, DockTab } from '../dockTab.ts';
import { liveJobState } from './liveJobState.ts';
import { liveEvents, liveFeed, liveProgress } from './LiveJobDetails.tsx';

/** The Live job tab: what the status reports say now, and the feed of the last 60 s. Honest when nothing runs. */
function LivePane({ model }: { readonly model: WorkspaceModel | null }): ComponentChild {
  const view = model?.live.value ?? null;
  // What Run changed in the board's reporting at connect (W35, W36, W44) is in the Notes tab.
  usePublishNotes('reports', reportsNotes(view));
  if (view === null || !connected(view) || view.message === null) {
    return h('div', { class: 'live-empty', 'data-live': 'empty' }, h('strong', null, 'Connect to see live job data.'), h('p', null, 'State, feed and progress reported by the controller.'));
  }
  const advanced = uiLevel.value.value === 'advanced';
  const state = liveJobState(view, view.message);
  return h(
    'div',
    { class: 'live-grid', 'data-live': 'connected' },
    liveProgress(state),
    liveFeed(state),
    liveEvents(state, advanced),
    // Advanced: what Run changed in the board's reporting at connect (W35, W36, W44) and where the Position numbers
    // come from (moved here from the Position panel, owner 2026-11-09).
    advanced ? h('div', { class: 'live-dro' }, h(Dro, { message: view.message, elapsedMs: view.now - view.receivedAt })) : null,
  );
}

function LiveTabPane({ ctx }: { readonly ctx: DockContext; readonly active: boolean }): ComponentChild {
  return h(LivePane, { model: ctx.model });
}

export const liveJobTab: DockTab = {
  id: 'live',
  label: 'Live job',
  paneClass: 'live',
  available: () => true,
  Pane: LiveTabPane,
  dot: (ctx) => {
    const live = ctx.model?.live.value ?? null;
    return live !== null && connected(live);
  },
};
