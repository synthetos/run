import type { ViewPreset } from '@synthetos/gcode-view';
import { w13 } from '@synthetos/safety';
import { h, type ComponentChild } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type StateUpdater } from 'preact/hooks';
import type { FileTool } from '../../../gcode-worker/camTools.ts';
import type { PreviewResult } from '../../../gcode-worker/pipeline.ts';
import { ExpandButton, previewExpanded } from '../../../preview/expandPreview.tsx';
import { type PreviewParts } from '../../../preview/PreviewPanel.tsx';
import { on, progressText, type PreviewSlots, type PreviewViewActions, type PreviewViewState } from '../../../preview/PreviewView.tsx';
import type { JobScene } from '../../../preview/sceneModel.ts';
import { openSceneSettings, type ScenePart } from '../../../preview/sceneSettings.ts';
import { ViewButtons } from '../../../preview/SceneView.tsx';
import { ViewerOptions } from '../../../preview/ViewerOptions.tsx';
import { PreviewNotes } from '../../../preview/PreviewNotes.tsx';
import type { SceneKeyProps } from '../../../preview/SceneKey.ts';
import { ViewerMenu } from '../../../preview/ViewerMenu.tsx';
import { RowUnderPicture } from '../../../preview/RowUnderPicture.tsx';
import { ContextHelp } from '../../../shell/ContextHelp.tsx';
import { Dock } from '../../dock/Dock.tsx';
import { pendingOpen, reopening } from '../../fileBridge.ts';
import { jobUi } from '../../jobUi.ts';
import { jobStep, uiLevel } from '../../jobWorkflow.ts';
import { type WorkspaceModel } from '../../model.ts';
import { ToolMismatchNotes } from '../../ToolMismatchNotes.tsx';
import { openToolNumber } from '../../toolNumbers.ts';
import { type StopHooks } from '../JobViews.ts';
import { RunBridge } from './bridge.ts';
import { RunInspector, type InspTab } from './inspector.tsx';
import { StepBar } from './StepBar.tsx';
import { UnitDialog } from './UnitChoice.tsx';
import { JobWorkPanel } from './steps.tsx';
import { TraverseToggle } from './traverses.tsx';

/** No file, no described tools (one array, so the note's memo holds). */
const NO_FILE_TOOLS: readonly FileTool[] = Object.freeze([]);

export function runLayout(parts: PreviewParts, model: WorkspaceModel | null, onView: (view: string) => void, stops: StopHooks = {}): ComponentChild {
  return h(RunLayout, { parts, model, onView, stops });
}

function RunLayout({ parts, model, onView, stops }: { readonly parts: PreviewParts; readonly model: WorkspaceModel | null; readonly onView: (view: string) => void; readonly stops: StopHooks }): ComponentChild {
  const { state, actions, slots, scene } = parts;
  const simple = uiLevel.value.value !== 'advanced';
  const [tab, setTab] = useState<InspTab>('jog');
  const [preset, setPreset] = useState<ViewPreset>('iso');
  const step = jobStep.value;
  const { active, job } = jobUi(model?.live.value ?? null);
  const phase = job?.phase ?? '';
  const view = useRef<HTMLDivElement>(null);
  // Bring a new stop into view once. Leave the jog pad and other steps
  // accessible again while the same stop is waiting.
  useLayoutEffect(() => {
    if (!phase || !['toolChange','programStop','breakpoint','refused','failed'].includes(phase)) return;
    previewExpanded.value = false;
    jobStep.value = 'run';
    const root = view.current;
    if (root) root.scrollTop = 0;
    const panel = root?.querySelector('.job-panel-scroll');
    if (panel) panel.scrollTop = 0;
  }, [phase]);
  useEffect(() => { if (active) jobStep.value = 'run'; }, [active]);
  const loading = state.status === 'loading';
  const disabled = !state.ready || loading || active;
  const result = state.status === 'ready' ? state.result : null;
  const sceneKey = sceneKeyOf({ parts, result, simple, active, onView });
  return h(
    'div',
    { ref: view, class: 'run-view job-view', 'data-region': 'preview', 'data-job-stage': step, 'data-preview-expanded': previewExpanded.value ? 'true' : 'false' },
    h(RunBridge, { parts }),
    unitQuestion(result, actions, active),
    // The file's tools against the tool table (tool-mismatch): a note, its actions and their confirmation.
    h(ToolMismatchNotes, { fileTools: result?.fileTools ?? NO_FILE_TOOLS, onView }),
    // The machine pane is a rail beside everything (OD-13 §3): it gets the view's full height, so it fits 720 px without scrolling.
    h(
      'div',
      { class: 'job-main' },
      // The top "No file open" bar is gone (spec §7): the file opens at step 1, projects live in the Projects view.
      // The bar carried the page's level-one heading; the page keeps one for the document outline, unseen.
      h('h1', { class: 'sr-only', id: 'run-title' }, 'Job'),
      h(StepBar, { parts, model }),
      h(
        'div',
        { class: 'workspace-grid run-grid job-grid' },
        h(JobWorkPanel, { parts, model, stops, onView, onZeroZ: () => setTab('zero') }),
        h(
          'div',
          { class: 'canvas-column' },
          previewViewer({ result, scene, state, parts, slots, simple, disabled, preset, actions, setPreset, sceneKey, loading }),
          h(RowUnderPicture, { play: parts.play, state, result, actions, sceneKey }),
        ),
        h(Dock, { parts, model, stops, running: active, receipt: step === 'run' && ['failed','stopped'].includes(phase) }),
      ),
    ),
    h(RunInspector, { model, stops, tab, setTab, fileTool: parts.tool?.number ?? null }),
  );
}

function previewViewer({ result, scene, state, parts, slots, simple, disabled, preset, actions, setPreset, sceneKey, loading }: { readonly result: PreviewResult | null; readonly scene: JobScene | null; readonly state: PreviewViewState; readonly parts: PreviewParts; readonly slots: PreviewSlots; readonly simple: boolean; readonly disabled: boolean; readonly preset: ViewPreset; readonly actions: PreviewViewActions; readonly setPreset: Dispatch<StateUpdater<ViewPreset>>; readonly sceneKey: SceneKeyProps | null; readonly loading: boolean }): ComponentChild {
  return h(
    'div',
    { class: 'viewer', ...(result === null ? {} : { 'data-lite': result.lite ? 'true' : 'false' }) },
    (scene !== null || result !== null) && !result?.lite ? h('div', { class: 'preview-drawing', 'data-preview': 'drawing', 'data-drawing': state.drawing, 'data-tool': parts.toolInPath?.map((v) => v.toFixed(3)).join(' ') }, slots.drawing ?? null) : null,
    viewerToolbar({ simple, parts, disabled, scene, result, state, preset, actions, setPreset, sceneKey }),
    h(PreviewNotes, { sceneKey }),
    viewerPrompt({ result, loading, scene, state }),
    loading
      ? h(
        'div',
        { class: 'empty-prompt preview-progress', role: 'status', 'data-preview': 'progress' },
        h('h2', null, progressText(state.progress)),
        h('button', { type: 'button', class: 'small', 'data-preview': 'cancel', ...on('onClick', actions.onCancel, (f) => () => { f(); }) }, 'Cancel')
      )
      : null,
  );
}

/** What the view menu, the colour key and the preview's notes read; null for a coarse file or an empty view. */
function sceneKeyOf({ parts, result, simple, active, onView }: { readonly parts: PreviewParts; readonly result: PreviewResult | null; readonly simple: boolean; readonly active: boolean; readonly onView: (view: string) => void }): SceneKeyProps | null {
  const { scene, tool } = parts;
  if ((scene === null && tool === null) || result?.lite) return null;
  return { scene, tool, markerPreview: parts.markerPreview, carve: parts.carve, simple, tools: parts.tools, planner: active,
    ...(active ? {} : { onOpen: (part: ScenePart) => openSceneSettings(part, onView), onAddTool: (n: number) => { openToolNumber(n); onView('tools'); } }) };
}

/** In place of a drawing, never over one: the file is opening, or it could not be checked. */
export function viewerPrompt({ result, loading, scene, state }: { readonly result: PreviewResult | null; readonly loading: boolean; readonly scene: JobScene | null; readonly state: PreviewViewState }): ComponentChild {
  if (result || loading) return null;
  const reopens = fileReopening();
  if (!reopens && state.status !== 'error') return null;
  const card = `empty-prompt${scene === null ? '' : ' scene-empty-prompt'}`;
  return h('div', { class: 'viewer-file-prompt' }, reopens
    ? h('div', { class: card, 'data-preview': 'reopening' }, h('h2', null, 'Opening the file…'))
    : h('div', { class: card },
      h('h2', null, 'The file could not be checked'),
      h('p', { class: 'preview-error', role: 'alert', 'data-preview': 'error' }, state.error ?? 'The preview failed.')));
}

function viewerToolbar({ simple, parts, disabled, scene, result, state, preset, actions, setPreset, sceneKey }: { readonly sceneKey: SceneKeyProps | null; readonly simple: boolean; readonly parts: PreviewParts; readonly disabled: boolean; readonly scene: JobScene | null; readonly result: PreviewResult | null; readonly state: PreviewViewState; readonly preset: ViewPreset; readonly actions: PreviewViewActions; readonly setPreset: Dispatch<StateUpdater<ViewPreset>> }): ComponentChild {
  return h(
    'div',
    { class: 'viewer-top' },
    // How the file is read and drawn: Advanced only (Simple keeps the defaults, Auto included), in plain words.
    simple ? null : h(ViewerOptions, { parts, disabled }),
    h(
      'div',
      { class: 'viewer-tools', role: 'group', 'aria-label': 'View' },
      sceneKey === null ? null : h(ViewerMenu, { scene: sceneKey.scene, carve: parts.carve, simple, ...(sceneKey.onOpen === undefined ? {} : { onOpen: sceneKey.onOpen }) }),
      h(TraverseToggle, { parts }),
      h(ExpandButton, null),
      (scene !== null || result !== null) && !result?.lite && state.drawing === 'webgl' ? h(ViewButtons, { current: preset, ...(actions.onView === undefined ? {} : { onView: (p: ViewPreset) => { setPreset(p); actions.onView?.(p); } }), ...(actions.onFit === undefined ? {} : { onFit: () => actions.onFit?.() }) }) : null,
      h(ContextHelp, { id: 'run-preview-help', label: 'About the preview', safety: 'W13', below: true, end: true }, w13())
    )
  );
}

function fileReopening(): boolean {
  return reopening.value || pendingOpen.value !== null;
}

function unitQuestion(result: PreviewResult | null, actions: PreviewViewActions, active: boolean) {
  return result?.fileUnits?.ask && actions.onUnits && !active ? h(UnitDialog, { result, choose: actions.onUnits }) : null;
}
