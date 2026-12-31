/**
 * The scene's key (owner, 2026-11-09: "the viewer shows the picture"): only the colour legends, compact. The
 * bed, the parts' settings links and the carving detail are in the viewer's settings menu (ViewerMenu.ts); every
 * explanation is in the Notes tab (previewNotes.ts). The tool the marker shows stays for screen readers.
 */
import { h, type ComponentChild } from 'preact';
import type { ActiveTool } from './activeTool.ts';
import type { JobScene } from './sceneModel.ts';
import type { ScenePart } from './sceneSettings.ts';
import { ToolLabel } from './ToolKey.tsx';
import { PREVIEW_MARKER_NOTE } from './previewMarker.ts';
import { CarveLabel, CarveLegend } from './CarveKey.tsx';
import type { CarveInfo } from './useCarve.ts';
import { ToolLegend } from './ToolLegend.tsx';
import { PlannerLegend } from './PlannerLegend.tsx';
import type { ToolColorView } from './useToolColors.ts';

export interface SceneKeyProps {
  readonly scene: JobScene | null;
  /** Opens a part's settings; without it (a job owns the machine) there are no links. */
  readonly onOpen?: (part: ScenePart) => void;
  /** The tool the marker shows, or null before a file is open. */
  readonly tool?: ActiveTool | null;
  /** Opens the tool table for a missing T number; without it there is no link. */
  readonly onAddTool?: (number: number) => void;
  /** The marker is the planned position at the scrubbed line, not the machine: the key says so. */
  readonly markerPreview?: boolean;
  /** The stock carving (useCarve.ts), or null when nothing is carved. */
  readonly carve?: CarveInfo | null;
  /** The Simple level: the tool in plain words and the notes that matter, no bed name, carving detail or links. */
  readonly simple?: boolean;
  /** Colour by tool: the legend's entries, colours and pick (useToolColors.ts), or null. */
  readonly tools?: ToolColorView | null;
  /** A job runs and its lines are drawn by planner state: the legend says what each look means. */
  readonly planner?: boolean;
}

function stockColor(scene: JobScene | null) {
  return scene?.layers.solids.find((s) => s.tag === 'stock')?.color ?? null;
}

function colorLegend(tools: ToolColorView | null) {
  return tools === null || tools.entries.length < 2 ? null : h(ToolLegend, { entries: tools.entries, palette: tools.palette, focus: tools.focus, onFocus: tools.setFocus });
}

function markerLabel(tool: ActiveTool | null, markerPreview: boolean) {
  return h('span', { class: 'sr-only' }, tool === null ? null : h(ToolLabel, { tool }), markerPreview ? h('span', { 'data-scene': 'tool-preview' }, ` ${PREVIEW_MARKER_NOTE}`) : null);
}

export function SceneKey({ scene = null, tool = null, markerPreview = false, carve = null, tools = null, planner = false }: SceneKeyProps): ComponentChild {
  const stock = stockColor(scene);
  const failed = carve !== null && carve.status.value.failed !== null;
  return h(
    'div',
    { class: 'scene-key', 'data-key-level': 'simple' },
    h(
      'div',
      { class: 'viewer-key scene-key-line' },
      // The colour legend is the key (owner, 2026-11-09): compact, over the drawing.
      colorLegend(tools),
      // While a job runs, what the lines' looks mean (done, executing, in the planner, waiting, not sent).
      planner ? h(PlannerLegend, null) : null,
      // The carved stock's colours: stock, cut, and below the stock when it goes there.
      carve === null ? null : h(CarveLegend, { carve, stock }),
      // For screen readers and tests: the tool the marker shows, and that it is the planned position. Not drawn.
      markerLabel(tool, markerPreview),
      // The carve's test hooks, hidden; a stopped carve says so.
      carve !== null ? h(CarveLabel, { carve, simple: !failed }) : null,
    ),
  );
}
